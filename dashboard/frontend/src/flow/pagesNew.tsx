/** New project pages: Monitoring, AI Healer, Infrastructure map, Analytics. All from live backend data. */
import { useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { formatDuration } from '../lib/format'
import {
  BarChart,
  CheckStrip,
  LatencyChart,
  StackBar,
  TableView,
  type Bar,
} from './charts'
import { ApprovalCard, PauseCard } from './incidentUi'
import {
  Ago,
  EmptyState,
  KV,
  Metric,
  MetricGrid,
  Panel,
  Pill,
  SectionHead,
  StatusPill,
  Unavailable,
} from './kit'
import { HealthDetails, Services } from './ManagedProject'
import {
  FailurePropagationView,
  type MapEdge,
  type MapNode,
} from './InfrastructureFailure'
import {
  avgLatency,
  formatMs,
  formatPct,
  mttr,
  percentile,
  spanLabel,
  uptime,
  type IncidentView,
  type ServiceHealth,
} from './model'
import { ModeSwitch } from './Overview'
import { useShell } from './ProjectLayout'
import { useGuardrailsMutation, useStepModeMutation } from '../hooks/useAgent'
import type { Guardrails, GuardrailsUpdate } from '../types/api'
import { Dot, Icon } from './ui'
import { ResourceUsage, ServiceTable } from './widgets'
import type { Tone } from './incident'

/* ------------------------------------------------------------------ monitoring */

export function MonitoringPage() {
  const { view, managed, actions, toast } = useShell()
  const check = useMutation({
    mutationFn: () => (actions.check ? actions.check() : Promise.resolve(null)),
    onSuccess: () => {
      actions.refresh()
      toast('Health check completed')
    },
    onError: (e) => toast(e.message),
  })
  const recent = view.checks.slice(-60)
  const latencies = view.checks
    .map((c) => c.latencyMs)
    .filter((v): v is number => v != null)
  const failedRun = (() => {
    let n = 0
    for (let i = view.checks.length - 1; i >= 0 && !view.checks[i].ok; i -= 1)
      n += 1
    return n
  })()
  const orders = useShellOrders()

  return (
    <div className="page">
      <SectionHead
        title="Monitoring"
        desc={view.checkSource}
        actions={
          actions.check ? (
            <button
              className="btn sm"
              disabled={check.isPending}
              onClick={() => check.mutate()}
            >
              <Icon.Refresh size={14} />{' '}
              {check.isPending ? 'Checking…' : 'Run check now'}
            </button>
          ) : (
            <span className="dim small">The canary runs continuously</span>
          )
        }
      />
      <MetricGrid>
        <Metric
          label="Current status"
          value={view.health.label}
          tone={view.health.tone}
          sub={view.health.sub}
        />
        <Metric
          label="Check success"
          value={formatPct(uptime(recent))}
          sub={recent.length ? `last ${spanLabel(recent)}` : 'No checks yet'}
        />
        <Metric
          label="Avg response"
          value={formatMs(avgLatency(view.checks))}
          sub={`p95 ${formatMs(percentile(latencies, 95))}`}
        />
        <Metric
          label="Slowest check"
          value={formatMs(latencies.length ? Math.max(...latencies) : null)}
          sub="In the window on screen"
        />
        <Metric
          label="Failing in a row"
          value={failedRun}
          tone={failedRun ? 'bad' : ''}
          sub={failedRun ? 'Consecutive failed checks' : 'Latest check passed'}
        />
      </MetricGrid>

      <Panel
        title="Health checks"
        icon={<Icon.Pulse size={15} />}
        actions={<span className="dim small">{spanLabel(view.checks)}</span>}
      >
        <CheckStrip checks={view.checks} slots={80} />
        <LatencyChart checks={view.checks} height={220} />
        <p className="dim small">
          History builds up while this page is open: the API returns only the
          most recent checks
          {view.kind === 'legacy'
            ? ' (20 canary runs)'
            : ' (health history and recent health events)'}
          .
        </p>
      </Panel>

      <Panel title="Services" icon={<Icon.Server size={15} />} flush>
        <ServiceTable services={view.services} kind={view.kind} />
      </Panel>

      <div className="grid-2">
        {view.kind === 'legacy' ? (
          <Panel title="Queue & orders" icon={<Icon.Box size={15} />}>
            <div className="kvs">
              <KV label="Jobs waiting">
                {view.queue ? view.queue.depth : 'unavailable'}
              </KV>
              <KV label="Dead-letter">
                <span className={view.queue?.dead ? 'warn' : ''}>
                  {view.queue ? view.queue.dead : 'unavailable'}
                </span>
              </KV>
              {orders?.map((o) => (
                <KV key={o.status} label={`Orders ${o.status}`}>
                  {o.n}
                </KV>
              ))}
              <KV label="Symptom watcher">{view.watcher ?? 'No symptom'}</KV>
            </div>
          </Panel>
        ) : null}
        <div className="stack">
          <ResourceUsage />
          <Unavailable
            title="Uptime SLA history"
            icon={<Icon.Clock size={15} />}
          >
            Check results are not stored long-term by the backend, so uptime is
            only shown for the window on screen.
          </Unavailable>
        </div>
      </div>

      {managed?.health ? (
        <Panel
          title="Latest health observation per service"
          icon={<Icon.Doc size={15} />}
        >
          <HealthDetails health={managed.health} />
        </Panel>
      ) : null}
      {managed ? (
        <Services
          projectId={view.id}
          services={managed.project.discovered_services.map(
            (s) =>
              managed.health?.services.find((h) => h.service === s.service)
                ?.container ?? s,
          )}
        />
      ) : null}
    </div>
  )
}

function useShellOrders() {
  const { legacy } = useShell()
  const orders = legacy?.state?.orders
  return Array.isArray(orders)
    ? orders.map((o) => ({ status: o.ticket_status, n: Number(o.n) }))
    : null
}

/* ------------------------------------------------------------------ AI healer */

const LOOP: Array<[string, string, ReactNode]> = [
  ['Detect', 'Canary / health rules fail', <Icon.Radar size={16} key="d" />],
  [
    'Diagnose',
    'Read-only tools + model reasoning',
    <Icon.Spark size={16} key="g" />,
  ],
  [
    'Policy',
    'Code-enforced rules gate every change',
    <Icon.Shield size={16} key="p" />,
  ],
  ['Heal', 'One allowed, reversible action', <Icon.Box size={16} key="h" />],
  [
    'Verify',
    'Independent check decides recovery',
    <Icon.Proof size={16} key="v" />,
  ],
]

function ManagedApprovals() {
  const { view, actions, toast } = useShell()
  const decide = useMutation({
    mutationFn: ({
      id,
      decision,
    }: {
      id: string
      decision: 'approve' | 'deny'
    }) => actions.approve(id, decision),
    onSuccess: (_d, v) => {
      actions.refresh()
      toast(v.decision === 'approve' ? 'Approved' : 'Denied')
    },
    onError: (e) => toast(e.message),
  })
  return (
    <>
      {view.approvals.map((a) => (
        <div className="callout warn" key={a.id}>
          <div className="callout-h">
            <code>{a.action}</code>{' '}
            <span className="dim right">{a.incident}</span>
          </div>
          <p className="dim">{a.reason}</p>
          <div className="actions">
            <button
              className="btn sm"
              disabled={decide.isPending}
              onClick={() => decide.mutate({ id: a.id, decision: 'deny' })}
            >
              Deny
            </button>
            <button
              className="btn sm primary"
              disabled={decide.isPending}
              onClick={() => decide.mutate({ id: a.id, decision: 'approve' })}
            >
              Approve
            </button>
          </div>
        </div>
      ))}
    </>
  )
}

const LIMIT_OF: Record<string, 'max_actions' | 'max_restarts'> = {
  R2: 'max_actions',
  R3: 'max_restarts',
}

/** Guardrails list with an Edit mode: switch editable rules off/on and tune the R2/R3 limits.
 *  The agent enforces the locks (R1, R7, R8) and the bounds again on the server. */
function GuardrailsEditor({
  rules,
  guardrails,
}: {
  rules: Array<[string, string]>
  guardrails: Guardrails | undefined
}) {
  const { toast } = useShell()
  const save = useGuardrailsMutation()
  const [draft, setDraft] = useState<GuardrailsUpdate | null>(null)
  const editing = draft !== null && guardrails !== undefined
  const off = new Set(editing ? draft.disabled : (guardrails?.disabled ?? []))

  const start = () =>
    guardrails &&
    setDraft({
      disabled: [...guardrails.disabled],
      max_actions: guardrails.max_actions,
      max_restarts: guardrails.max_restarts,
    })

  const toggle = (id: string) =>
    draft &&
    setDraft({
      ...draft,
      disabled: off.has(id)
        ? draft.disabled.filter((r) => r !== id)
        : [...draft.disabled, id],
    })

  const submit = () => {
    if (!draft || !guardrails) return
    const newlyOff = draft.disabled.filter((r) => !guardrails.disabled.includes(r))
    if (
      newlyOff.length &&
      !window.confirm(
        `Turn off ${newlyOff.join(', ')}? The agent will be able to act without ${
          newlyOff.length === 1 ? 'that check' : 'those checks'
        }. R1, R7 and R8 always stay on.`,
      )
    )
      return
    save.mutate(draft, {
      onSuccess: () => {
        setDraft(null)
        toast('Guardrails saved. The agent uses them from its next action.')
      },
      onError: (e) => toast(e.message),
    })
  }

  return (
    <div className="stack">
      <div className="rules">
        {rules.map(([id, text]) => {
          const locked = guardrails?.locked.includes(id) ?? true
          const limitKey = LIMIT_OF[id]
          const range = limitKey ? guardrails?.limits[limitKey] : undefined
          return (
            <div className={`rule${editing ? ' rule-edit' : ''}${off.has(id) ? ' rule-off' : ''}`} key={id}>
              <span className="mono">{id}</span>
              <span className="dim">
                {text}
                {!editing && off.has(id) ? (
                  <>
                    {' '}
                    <Pill tone="bad">Off</Pill>
                  </>
                ) : null}
                {editing && limitKey && range && !off.has(id) ? (
                  <label className="rule-limit">
                    Limit{' '}
                    <select
                      className="input"
                      value={draft[limitKey]}
                      onChange={(e) =>
                        setDraft({ ...draft, [limitKey]: Number(e.target.value) })
                      }
                    >
                      {Array.from({ length: range[1] - range[0] + 1 }, (_, i) => range[0] + i).map(
                        (n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                ) : null}
              </span>
              {editing ? (
                locked ? (
                  <span className="dim small rule-lock" title="Locked for safety">
                    <Icon.Lock size={13} /> Locked
                  </span>
                ) : (
                  <button
                    className={`switch ${off.has(id) ? '' : 'on'}`}
                    role="switch"
                    aria-checked={!off.has(id)}
                    aria-label={`Enforce ${id}`}
                    disabled={save.isPending}
                    onClick={() => toggle(id)}
                  />
                )
              ) : null}
            </div>
          )
        })}
      </div>
      {guardrails ? (
        editing ? (
          <div className="rule-actions">
            <span className="dim small">
              R1 (scope), R7 (no DB writes) and R8 (mode) are locked for safety.
            </span>
            <button className="btn sm" disabled={save.isPending} onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button className="btn sm primary" disabled={save.isPending} onClick={submit}>
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        ) : (
          <div className="rule-actions">
            <button className="btn sm" onClick={start}>
              Edit guardrails
            </button>
          </div>
        )
      ) : null}
    </div>
  )
}

export function HealerPage() {
  const { view, legacy, actions, toast } = useShell()
  const step = useStepModeMutation()
  const investigate = useMutation({
    mutationFn: actions.investigate,
    onSuccess: () => {
      actions.refresh()
      toast('Investigation started')
    },
    onError: (e) => toast(e.message),
  })
  const inc = view.incidents
  const diagnosed = inc.filter((i) => i.rootCause).length
  const acted = inc.filter((i) => i.actions.length).length
  const verified = inc.filter((i) => i.verification?.passed).length
  const escalated = inc.filter((i) => i.status === 'escalated').length
  const stages = [inc.length, diagnosed, acted, acted, verified]
  const pause = legacy?.state?.pause ?? null
  const modelTone: Tone =
    view.agent.ready === true ? 'ok' : view.agent.ready === false ? 'bad' : ''

  return (
    <div className="page">
      <SectionHead
        title="Self-healing"
        desc="The on-call agent for this project: its model, autonomy, guardrails, pending decisions and recent diagnoses."
        actions={
          <button
            className="btn sm primary"
            disabled={investigate.isPending || view.agent.busy}
            onClick={() => investigate.mutate()}
          >
            <Icon.Spark size={14} />{' '}
            {view.agent.busy ? 'Investigating…' : 'Investigate now'}
          </button>
        }
      />
      <MetricGrid>
        <Metric
          label="Model"
          value={<span className="metric-text">{view.agent.model ?? '–'}</span>}
          sub={
            <Pill tone={modelTone}>
              {view.agent.ready === true
                ? 'Ready'
                : view.agent.ready === false
                  ? 'Error'
                  : 'Status not reported'}
            </Pill>
          }
        />
        <Metric
          label="Autonomy"
          value={<span className="metric-text">{view.mode ?? '–'}</span>}
          sub="Recovery mode"
        />
        <Metric
          label="Agent"
          value={view.agent.busy ? 'Working' : 'Idle'}
          tone={view.agent.busy ? 'warn' : ''}
          sub={view.agent.busy ? 'An incident is open' : 'Watching'}
        />
        <Metric
          label="Pending approvals"
          value={view.approvals.length}
          tone={view.approvals.length ? 'warn' : ''}
          sub="Waiting for you"
        />
        <Metric
          label="Escalations"
          value={escalated}
          tone={escalated ? 'bad' : ''}
          sub={`of ${inc.length} incidents`}
        />
      </MetricGrid>
      {view.agent.error ? (
        <div className="callout bad">Model error: {view.agent.error}</div>
      ) : null}

      {view.approvals.length || pause ? (
        <Panel title="Waiting for you" icon={<Icon.Alert size={15} />}>
          <div className="stack">
            {pause ? <PauseCard pause={pause} /> : null}
            {legacy ? (
              (legacy.state?.approvals ?? []).map((a) => (
                <ApprovalCard
                  key={a.id}
                  approval={a}
                  timeoutSeconds={legacy.state?.approval_timeout_s ?? 0}
                />
              ))
            ) : (
              <ManagedApprovals />
            )}
          </div>
        </Panel>
      ) : null}

      <Panel
        title="Healing loop"
        icon={<Icon.Refresh size={15} />}
        actions={
          <span className="dim small">
            counts from this project’s incidents
          </span>
        }
      >
        <div className="loop">
          {LOOP.map(([name, text, icon], i) => (
            <div className="loop-step" key={name}>
              <span className="loop-ic">{icon}</span>
              <b>{name}</b>
              <span className="dim small">{text}</span>
              <span className="loop-n">{stages[i]}</span>
              {i < LOOP.length - 1 ? (
                <i className="loop-arrow" aria-hidden="true" />
              ) : null}
            </div>
          ))}
        </div>
      </Panel>

      <div className="grid-2">
        <Panel title="Autonomy" icon={<Icon.Gear size={15} />}>
          {legacy ? (
            <div className="stack">
              <ModeSwitch state={legacy.state} />
              <div className="setting">
                <div>
                  <b>Step-through</b>
                  <p className="dim">
                    Pause before every tool call and wait for you.
                  </p>
                </div>
                <button
                  className={`switch ${legacy.state?.step_through ? 'on' : ''}`}
                  role="switch"
                  aria-checked={Boolean(legacy.state?.step_through)}
                  aria-label="Step-through"
                  disabled={!legacy.state || step.isPending}
                  onClick={() => step.mutate(!legacy.state?.step_through)}
                />
              </div>
              <p className="dim small">
                Observe never changes anything · Ask first waits for approval ·
                Autopilot runs safe, reversible fixes.
              </p>
            </div>
          ) : (
            <div className="stack">
              <div className="kvs">
                <KV label="Mode">{view.mode}</KV>
                <KV label="Circuit breaker">
                  {view.agent.breaker?.tripped ? (
                    <Pill tone="bad">Tripped: {view.agent.breaker.reason}</Pill>
                  ) : (
                    <Pill tone="ok">Armed</Pill>
                  )}
                </KV>
              </div>
              <Link className="btn sm" to={`/p/${view.id}/settings`}>
                Change mode and permissions
              </Link>
            </div>
          )}
        </Panel>
        <Panel title="Guardrails" icon={<Icon.Shield size={15} />}>
          {view.agent.rules.length ? (
            <GuardrailsEditor
              rules={view.agent.rules}
              guardrails={legacy?.state?.guardrails}
            />
          ) : (
            <div className="stack">
              <span className="dim small">
                Tools available to the project agent
              </span>
              <ul className="checklist">
                {view.agent.allowedActions.map((a) => (
                  <li key={a} className="ok">
                    <Icon.Check size={14} /> <span className="mono">{a}</span>
                  </li>
                ))}
                <li className="bad">
                  <Icon.Cross size={14} />{' '}
                  <span>Shell, arbitrary Docker commands, database writes</span>
                </li>
              </ul>
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Recent diagnoses" icon={<Icon.Spark size={15} />} flush>
        {inc.filter((i) => i.rootCause).length ? (
          <div className="diag-list">
            {inc
              .filter((i) => i.rootCause)
              .slice(0, 6)
              .map((i) => (
                <Link
                  key={i.id}
                  className="diag-item"
                  to={`/p/${view.id}/incidents/${encodeURIComponent(i.id)}`}
                >
                  <div className="diag-top">
                    <b className="mono">
                      {i.id.length > 26 ? `${i.id.slice(0, 26)}…` : i.id}
                    </b>
                    <StatusPill status={i.status} />
                    <span className="grow" />
                    {i.confidence ? (
                      <span className="tag">confidence {i.confidence}</span>
                    ) : null}
                    <Ago ts={i.started} />
                  </div>
                  <p>{i.rootCause}</p>
                  {i.plannedAction ? (
                    <span className="dim small">
                      Planned: {i.plannedAction}
                    </span>
                  ) : null}
                </Link>
              ))}
          </div>
        ) : (
          <EmptyState
            compact
            icon={<Icon.Spark size={18} />}
            title="No diagnoses yet"
          >
            Diagnoses recorded by the model during incidents appear here.
          </EmptyState>
        )}
      </Panel>
    </div>
  )
}

/* ------------------------------------------------------------------ infrastructure map */

const HEALTH_TONE: Record<ServiceHealth, Tone> = {
  healthy: 'ok',
  degraded: 'warn',
  down: 'bad',
  unknown: '',
}

function useMapModel(): { nodes: MapNode[]; edges: MapEdge[]; note: string } {
  const { view, legacy, managed } = useShell()
  if (view.kind === 'legacy') {
    const svc = (name: string) => view.services.find((s) => s.name === name)
    const tone = (name: string): Tone => {
      const s = svc(name)
      return s ? HEALTH_TONE[s.health] : ''
    }
    const sub = (name: string) => {
      const s = svc(name)
      return s ? `${s.state} · ${s.restarts ?? 0} restarts` : 'no status'
    }
    const state = legacy?.state
    const redisOk = state ? !('error' in state.queue) : null
    const dbOk = state ? Array.isArray(state.orders) : null
    return {
      note: 'Topology as declared in docker-compose.yml. Shop, worker and provider show live container state. Redis and Postgres show whether the agent’s read-only queries succeed.',
      nodes: [
        {
          id: 'agent',
          label: 'Healer agent',
          sub: view.agent.model ?? 'agent',
          x: 90,
          y: 60,
          tone: legacy?.offline ? 'bad' : 'ok',
          kind: 'agent',
        },
        {
          id: 'canary',
          label: 'Canary buyer',
          sub: 'books a ticket every few seconds',
          x: 90,
          y: 200,
          tone: view.checks.at(-1)?.ok ? 'ok' : view.checks.length ? 'bad' : '',
          kind: 'probe',
        },
        {
          id: 'shop',
          label: 'shop',
          sub: sub('shop'),
          x: 330,
          y: 200,
          tone: tone('shop'),
          kind: 'service',
        },
        {
          id: 'redis',
          label: 'redis',
          sub:
            redisOk == null
              ? '–'
              : redisOk
                ? `queue ${view.queue?.depth ?? 0} · dlq ${view.queue?.dead ?? 0}`
                : 'query failed',
          x: 560,
          y: 110,
          tone: redisOk == null ? '' : redisOk ? 'ok' : 'bad',
          kind: 'data',
        },
        {
          id: 'db',
          label: 'postgres',
          sub:
            dbOk == null
              ? '–'
              : dbOk
                ? `${view.orders ?? 0} orders`
                : 'query failed',
          x: 560,
          y: 300,
          tone: dbOk == null ? '' : dbOk ? 'ok' : 'bad',
          kind: 'data',
        },
        {
          id: 'worker',
          label: 'worker',
          sub: sub('worker'),
          x: 790,
          y: 200,
          tone: tone('worker'),
          kind: 'service',
        },
        {
          id: 'provider',
          label: 'provider',
          sub: sub('provider'),
          x: 790,
          y: 340,
          tone: tone('provider'),
          kind: 'external',
        },
      ],
      edges: [
        { from: 'agent', to: 'canary', label: 'runs' },
        { from: 'canary', to: 'shop', label: 'POST /checkout' },
        { from: 'shop', to: 'redis', label: 'enqueue' },
        { from: 'shop', to: 'db', label: 'orders' },
        { from: 'worker', to: 'redis', label: 'consume' },
        { from: 'worker', to: 'db', label: 'update' },
        { from: 'worker', to: 'provider', label: 'POST /issue' },
        { from: 'agent', to: 'redis', label: 'read-only', dashed: true },
      ],
    }
  }
  const project = managed?.project
  const services = view.services
  const engine = project?.connector.engine_version
  const nodes: MapNode[] = [
    {
      id: 'agent',
      label: 'Healer agent',
      sub: 'project-scoped',
      x: 90,
      y: 200,
      tone: 'ok',
      kind: 'agent',
    },
    {
      id: 'docker',
      label: 'Docker Engine',
      sub: engine
        ? `v${engine} · ${project?.connector_id ?? ''}`
        : (project?.connector.status ?? 'not connected'),
      x: 330,
      y: 200,
      tone: project?.connector.status === 'connected' ? 'ok' : 'bad',
      kind: 'data',
    },
  ]
  const edges: MapEdge[] = [
    { from: 'agent', to: 'docker', label: 'local connector' },
  ]
  const gap =
    services.length > 1 ? Math.min(140, 300 / (services.length - 1)) : 0
  services.forEach((s, i) => {
    const y = 200 - (gap * (services.length - 1)) / 2 + i * gap
    nodes.push({
      id: `svc-${s.name}`,
      label: s.name,
      sub: `${s.state}${s.dockerHealth ? ` · ${s.dockerHealth}` : ''}`,
      x: 570,
      y,
      tone: HEALTH_TONE[s.health],
      kind: 'service',
    })
    edges.push({ from: 'docker', to: `svc-${s.name}`, label: 'label match' })
    if (s.endpoint) {
      nodes.push({
        id: `ep-${s.name}`,
        label: 'Health endpoint',
        sub: `${s.httpStatus ?? 'no response'} · ${formatMs(s.latencyMs)}`,
        x: 800,
        y,
        tone: s.httpStatus && s.httpStatus < 400 ? 'ok' : 'bad',
        kind: 'probe',
      })
      edges.push({
        from: 'agent',
        to: `ep-${s.name}`,
        label: 'HTTP probe',
        dashed: true,
      })
      edges.push({ from: `svc-${s.name}`, to: `ep-${s.name}` })
    }
  })
  return {
    nodes,
    edges,
    note: 'Built from the services the Docker connector discovered via the com.nirvighnam.project_id label. Dependencies between your services are not discovered, so none are drawn.',
  }
}

export function InfraPage() {
  const { view } = useShell()
  const { nodes, edges, note } = useMapModel()
  const [focus, setFocus] = useState<string | null>(null)
  const [mode, setMode] = useState<'topology' | 'propagation'>('topology')
  const W = 900
  const H = 400
  const at = (id: string) => nodes.find((n) => n.id === id)

  return (
    <div className="page">
      <SectionHead
        title="Infrastructure map"
        desc={
          mode === 'topology'
            ? note
            : 'Live observations and incident evidence are shown separately from configured paths; communication alone does not establish cause.'
        }
        actions={
          <div className="infra-mode" role="group" aria-label="Infrastructure map mode">
            <button
              type="button"
              className={`infra-mode-btn ${mode === 'topology' ? 'on' : ''}`}
              aria-pressed={mode === 'topology'}
              onClick={() => setMode('topology')}
            >
              Infrastructure Topology
            </button>
            <button
              type="button"
              className={`infra-mode-btn ${mode === 'propagation' ? 'on' : ''}`}
              aria-pressed={mode === 'propagation'}
              onClick={() => setMode('propagation')}
            >
              Failure Propagation
            </button>
          </div>
        }
      />
      {mode === 'topology' ? (
        <>
          <Panel flush>
              <div className="map" style={{ aspectRatio: `${W} / ${H}` }}>
                <svg
                  viewBox={`0 0 ${W} ${H}`}
                  className="map-edges"
                  aria-hidden="true"
                >
                  {edges.map((e, i) => {
                    const a = at(e.from)
                    const b = at(e.to)
                    if (!a || !b) return null
                    const mx = (a.x + b.x) / 2
                    const hl = focus && (e.from === focus || e.to === focus)
                    // A probe that skips over nodes on the same row arcs above them instead of running through them.
                    const arc =
                      e.dashed &&
                      Math.abs(a.y - b.y) < 1 &&
                      Math.abs(b.x - a.x) > 300
                    const d = arc
                      ? `M${a.x},${a.y - 18} C${a.x + 60},${a.y - 120} ${b.x - 60},${b.y - 120} ${b.x},${b.y - 18}`
                      : `M${a.x},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x},${b.y}`
                    const ly = arc ? a.y - 100 : (a.y + b.y) / 2 - 8
                    return (
                      <g key={i} className={hl ? 'hl' : focus ? 'fade' : ''}>
                        <path d={d} className={e.dashed ? 'dashed' : ''} />
                        {e.label ? (
                          <text x={mx} y={ly} textAnchor="middle">
                            {e.label}
                          </text>
                        ) : null}
                      </g>
                    )
                  })}
                </svg>
                {nodes.map((n) => (
                  <button
                    key={n.id}
                    className={`map-node k-${n.kind} ${n.tone} ${focus === n.id ? 'on' : ''} ${focus && focus !== n.id ? 'fade' : ''}`}
                    style={{
                      left: `${(n.x / W) * 100}%`,
                      top: `${(n.y / H) * 100}%`,
                    }}
                    onClick={() => setFocus(focus === n.id ? null : n.id)}
                    onMouseEnter={() => setFocus(n.id)}
                    onMouseLeave={() => setFocus(null)}
                  >
                    <span className="map-node-h">
                      <Dot tone={n.tone} live={n.tone === 'bad'} />
                      <b>{n.label}</b>
                    </span>
                    <span className="map-node-s">{n.sub}</span>
                  </button>
                ))}
              </div>
              <div className="map-legend">
                <span>
                  <Dot tone="ok" /> healthy / reachable
                </span>
                <span>
                  <Dot tone="warn" /> degraded
                </span>
                <span>
                  <Dot tone="bad" /> down / failing
                </span>
                <span>
                  <Dot /> no status
                </span>
                <span className="dim">
                  Dashed lines: the agent probes or reads, never writes
                </span>
              </div>
            </Panel>
            <Panel title="Nodes" icon={<Icon.Network size={15} />} flush>
              <table className="table">
                <thead>
                  <tr>
                    <th>Node</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Connections</th>
                  </tr>
                </thead>
                <tbody>
                  {nodes.map((n) => (
                    <tr key={n.id}>
                      <td>
                        <b>{n.label}</b>{' '}
                        <span className="dim small">{n.sub}</span>
                      </td>
                      <td>{n.kind}</td>
                      <td>
                        <Pill tone={n.tone}>
                          {n.tone === 'ok'
                            ? 'Healthy'
                            : n.tone === 'bad'
                              ? 'Failing'
                              : n.tone === 'warn'
                                ? 'Degraded'
                                : 'Unknown'}
                        </Pill>
                      </td>
                      <td className="dim">
                        {edges
                          .filter((e) => e.from === n.id || e.to === n.id)
                          .map(
                            (e) => at(e.from === n.id ? e.to : e.from)?.label,
                          )
                          .join(', ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
            {view.kind === 'managed' && !view.services.length ? (
              <EmptyState
                icon={<Icon.Network size={18} />}
                title="No services discovered"
                action={
                  <Link className="btn sm" to={`/p/${view.id}/setup`}>
                    Run discovery
                  </Link>
                }
              >
                Start the project’s containers with the Nirvighnam label, then run
                discovery.
              </EmptyState>
            ) : null}
        </>
      ) : (
        <FailurePropagationView view={view} nodes={nodes} edges={edges} />
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ analytics */

function perDay(incidents: IncidentView[], days = 14): Bar[] {
  const out: Bar[] = []
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  for (let i = days - 1; i >= 0; i -= 1) {
    const start = today.getTime() / 1000 - i * 86400
    const n = incidents.filter(
      (x) => x.started >= start && x.started < start + 86400,
    ).length
    const d = new Date(start * 1000)
    out.push({
      label: d.toLocaleDateString([], { day: 'numeric', month: 'short' }),
      value: n,
      title: d.toLocaleDateString([], {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      }),
    })
  }
  return out
}

export function AnalyticsPage() {
  const { view } = useShell()
  const inc = view.incidents
  const closed = inc.filter((i) => i.status !== 'investigating')
  const recovered = inc.filter((i) => i.status === 'recovered').length
  const partial = inc.filter((i) => i.status === 'partial').length
  const escalated = inc.filter((i) => i.status === 'escalated').length
  const active = inc.filter((i) => i.status === 'investigating').length
  const repair = mttr(inc)
  const latencies = view.checks
    .map((c) => c.latencyMs)
    .filter((v): v is number => v != null)
  const affected = new Map<string, number>()
  for (const i of inc)
    for (const a of i.affected) affected.set(a, (affected.get(a) ?? 0) + 1)
  const reasons = new Map<string, number>()
  for (const i of inc)
    if (i.escalationReason)
      reasons.set(
        i.escalationReason,
        (reasons.get(i.escalationReason) ?? 0) + 1,
      )
  const days = perDay(inc)

  return (
    <div className="page">
      <SectionHead
        title="Analytics"
        desc={
          view.kind === 'legacy'
            ? 'Computed from the incidents in agent memory (since the agent last started) and the checks seen while this page is open.'
            : 'Computed from this project’s incident registry and the health checks seen while this page is open.'
        }
      />
      <MetricGrid>
        <Metric label="Incidents" value={inc.length} sub={`${active} active`} />
        <Metric
          label="Auto-recovery rate"
          value={closed.length ? formatPct(recovered / closed.length, 0) : '–'}
          tone={recovered ? 'ok' : ''}
          sub={`${recovered} of ${closed.length} closed`}
        />
        <Metric
          label="Mean time to recover"
          value={repair == null ? '–' : formatDuration(0, repair)}
          sub="Verified recoveries only"
        />
        <Metric
          label="Escalation rate"
          value={closed.length ? formatPct(escalated / closed.length, 0) : '–'}
          tone={escalated ? 'bad' : ''}
          sub={`${escalated} handed to an operator`}
        />
        <Metric
          label="Check success"
          value={formatPct(uptime(view.checks))}
          sub={spanLabel(view.checks)}
        />
      </MetricGrid>

      <div className="grid-2-1">
        <Panel
          title="Incidents per day"
          icon={<Icon.Chart size={15} />}
          actions={<span className="dim small">last 14 days</span>}
        >
          {inc.length ? (
            <>
              <BarChart
                bars={days}
                label="Incidents per day, last 14 days"
                format={(v) => `${v} incident${v === 1 ? '' : 's'}`}
              />
              <TableView
                rows={days.filter((d) => d.value)}
                head={['Day', 'Incidents']}
                cells={(d) => [d.title, d.value]}
              />
            </>
          ) : (
            <EmptyState compact title="No incidents recorded">
              Nothing to chart yet.
            </EmptyState>
          )}
        </Panel>
        <Panel title="Outcomes" icon={<Icon.Proof size={15} />}>
          <StackBar
            label="Incident outcomes"
            segments={[
              { label: 'Recovered', value: recovered, tone: 'ok' },
              { label: 'Follow-up', value: partial, tone: 'info' },
              { label: 'Escalated', value: escalated, tone: 'bad' },
              { label: 'Active', value: active, tone: 'warn' },
            ]}
          />
          <div className="kvs">
            <KV label="Diagnosed">{inc.filter((i) => i.rootCause).length}</KV>
            <KV label="Acted on">
              {inc.filter((i) => i.actions.length).length}
            </KV>
            <KV label="Verifier passed">
              {inc.filter((i) => i.verification?.passed).length}
            </KV>
            <KV label="Verifier failed">
              {
                inc.filter((i) => i.verification && !i.verification.passed)
                  .length
              }
            </KV>
          </div>
        </Panel>
      </div>

      <div className="grid-3">
        <Panel title="Severity mix" icon={<Icon.Alert size={15} />}>
          <StackBar
            label="Severity"
            segments={[
              {
                label: 'Critical',
                value: inc.filter((i) => i.severity === 'critical').length,
                tone: 'bad',
              },
              {
                label: 'High',
                value: inc.filter((i) => i.severity === 'high').length,
                tone: 'warn',
              },
              {
                label: 'Medium',
                value: inc.filter((i) => i.severity === 'medium').length,
                tone: 'info',
              },
              {
                label: 'Low',
                value: inc.filter((i) => i.severity === 'low').length,
                tone: '',
              },
            ]}
          />
        </Panel>
        <Panel title="Most affected services" icon={<Icon.Server size={15} />}>
          {affected.size ? (
            <div className="hbars">
              {[...affected.entries()]
                .sort((a, b) => b[1] - a[1])
                .slice(0, 6)
                .map(([name, n]) => (
                  <div className="hbar" key={name}>
                    <span>{name}</span>
                    <span className="hbar-track">
                      <i
                        style={{
                          width: `${(n / Math.max(...affected.values())) * 100}%`,
                        }}
                      />
                    </span>
                    <b>{n}</b>
                  </div>
                ))}
            </div>
          ) : (
            <p className="dim">No incident names a service yet.</p>
          )}
        </Panel>
        <Panel title="Response time" icon={<Icon.Clock size={15} />}>
          <div className="kvs">
            <KV label="p50">{formatMs(percentile(latencies, 50))}</KV>
            <KV label="p95">{formatMs(percentile(latencies, 95))}</KV>
            <KV label="max">
              {formatMs(latencies.length ? Math.max(...latencies) : null)}
            </KV>
            <KV label="samples">{latencies.length}</KV>
          </div>
        </Panel>
      </div>

      <div className="grid-2">
        <Panel title="Escalation reasons" icon={<Icon.Alert size={15} />}>
          {reasons.size ? (
            <div className="kvs">
              {[...reasons.entries()].map(([r, n]) => (
                <KV key={r} label={r}>
                  {n}
                </KV>
              ))}
            </div>
          ) : (
            <p className="dim">No escalations.</p>
          )}
        </Panel>
        <Unavailable
          title="Long-term trends & cost"
          icon={<Icon.Chart size={15} />}
        >
          The backend does not keep a long-term metrics store, so weekly and
          monthly trends, SLA reports and cost analytics are not available yet.
        </Unavailable>
      </div>
    </div>
  )
}
