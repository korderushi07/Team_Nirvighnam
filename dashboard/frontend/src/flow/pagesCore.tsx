/** Project pages: Overview, Incidents (+ detail), Activity, Settings. */
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { agentApi, projectApi } from '../lib/api'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { formatTimestamp } from '../lib/format'
import type { EmailDelivery, IncidentStatus } from '../types/api'
import { CheckStrip, LatencyChart } from './charts'
import { IncidentBody } from './incidentUi'
import {
  Ago,
  EmptyState,
  KV,
  Metric,
  MetricGrid,
  Panel,
  Pill,
  SearchInput,
  SectionHead,
  SeverityTag,
  StatusPill,
  TabBar,
} from './kit'
import { ConnectionEvidence, ManagedControls, SettingsView } from './ManagedProject'
import {
  avgLatency,
  formatMs,
  formatPct,
  spanLabel,
  STATUS_GROUP,
  uptime,
  type ActivityKind,
  type Severity,
} from './model'
import { IncidentCard, LegacyToolbar } from './Overview'
import { useShell } from './ProjectLayout'
import { SettingsTab } from './Tabs'
import { Icon } from './ui'
import { confirmRemoveProject, useRemoveProject } from './workspace'
import { ActivityFeed, ActivityItem, duration, IncidentTable, KIND_META, ResourceUsage, ServiceTable } from './widgets'

/* ------------------------------------------------------------------ overview */

export function OverviewPage() {
  const { view, legacy, managed, toast } = useShell()
  const recent = view.checks.slice(-60)
  const up = uptime(recent)
  const active = view.incidents.filter((i) => i.status === 'investigating')
  const recovered = view.incidents.filter((i) => i.status === 'recovered').length
  const closed = view.incidents.filter((i) => i.status !== 'investigating').length
  const healthy = view.services.filter((s) => s.health === 'healthy').length
  const latency = avgLatency(view.checks.slice(-20))
  const lastCheck = view.checks.at(-1)
  const showLegacyCard = Boolean(legacy?.state?.incident) && legacy?.state?.incident?.status === 'investigating'

  return (
    <div className="page">
      {legacy ? <LegacyToolbar /> : null}
      {managed ? (
        <ManagedControls project={managed.project} incidents={managed.incidents} projectId={view.id} onDone={toast} />
      ) : null}
      {showLegacyCard ? <IncidentCard state={legacy?.state} /> : null}

      <MetricGrid>
        <Metric
          label="Check success"
          icon={<Icon.Pulse size={14} />}
          value={formatPct(up)}
          tone={up == null ? '' : up >= 0.99 ? 'ok' : up >= 0.9 ? 'warn' : 'bad'}
          sub={recent.length ? `last ${spanLabel(recent)}` : 'No checks yet'}
        />
        <Metric
          label="Active incidents"
          icon={<Icon.Alert size={14} />}
          value={active.length}
          tone={active.length ? 'warn' : ''}
          sub={`${view.incidents.length} total`}
          to={`/p/${view.id}/incidents`}
        />
        <Metric
          label="Verified recoveries"
          icon={<Icon.Proof size={14} />}
          value={recovered}
          tone={recovered ? 'ok' : ''}
          sub={closed ? `${formatPct(recovered / closed, 0)} of closed incidents` : 'No closed incidents'}
          to={`/p/${view.id}/analytics`}
        />
        <Metric
          label="Healthy services"
          icon={<Icon.Server size={14} />}
          value={view.services.length ? `${healthy}/${view.services.length}` : '–'}
          tone={view.services.length && healthy < view.services.length ? 'bad' : ''}
          sub={view.kind === 'managed' ? 'Container + HTTP rules' : 'Container state'}
          to={`/p/${view.id}/monitoring`}
        />
        <Metric
          label="Avg response"
          icon={<Icon.Clock size={14} />}
          value={formatMs(latency)}
          sub={latency == null ? 'Not reported by checks' : 'Last 20 checks'}
        />
      </MetricGrid>

      <div className="grid-2-1">
        <Panel
          title="Response time"
          icon={<Icon.Pulse size={15} />}
          actions={<span className="dim small">{spanLabel(view.checks)}</span>}
        >
          <CheckStrip checks={view.checks} slots={48} />
          <LatencyChart checks={view.checks} />
          <p className="dim small">{view.checkSource}</p>
        </Panel>
        <div className="stack">
          <Panel title="Health summary" icon={<Icon.Shield size={15} />}>
            <div className={`status-word ${view.health.tone}`}>{view.health.label}</div>
            <p className="dim">{view.health.sub}</p>
            <div className="kvs">
              <KV label="Last check">
                {lastCheck ? (
                  <>
                    <Pill tone={lastCheck.ok ? 'ok' : 'bad'}>{lastCheck.ok ? 'Passed' : 'Failed'}</Pill> <Ago ts={lastCheck.ts} />
                  </>
                ) : (
                  'none yet'
                )}
              </KV>
              <KV label="Agent mode">{view.mode ?? '–'}</KV>
              {legacy
                ? legacy.backend.metrics.map((m) => (
                    <KV key={m.label} label={m.label}>
                      <span className={m.tone ?? ''}>{m.value}</span>
                    </KV>
                  ))
                : null}
              {view.watcher ? <KV label="Watcher">{view.watcher}</KV> : null}
            </div>
          </Panel>
          <ResourceUsage />
        </div>
      </div>

      <Panel
        title="Service health"
        icon={<Icon.Server size={15} />}
        flush
        actions={
          <Link className="link small" to={`/p/${view.id}/monitoring`}>
            Monitoring →
          </Link>
        }
      >
        <ServiceTable services={view.services} kind={view.kind} />
      </Panel>

      <div className="grid-2">
        <Panel
          title="Recent incidents"
          icon={<Icon.Alert size={15} />}
          flush
          actions={
            <Link className="link small" to={`/p/${view.id}/incidents`}>
              View all →
            </Link>
          }
        >
          <IncidentTable incidents={view.incidents.slice(0, 5)} projectId={view.id} compact />
        </Panel>
        <Panel
          title="Recent agent activity"
          icon={<Icon.Timeline size={15} />}
          flush
          actions={
            <Link className="link small" to={`/p/${view.id}/activity`}>
              Timeline →
            </Link>
          }
        >
          <ActivityFeed events={view.activity} limit={7} />
        </Panel>
      </div>

      {managed ? <ConnectionEvidence project={managed.project} incidents={managed.incidents} /> : null}
    </div>
  )
}

/* ------------------------------------------------------------------ incidents */

type IncidentTab = 'active' | 'resolved' | 'failed' | 'all'
const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low']

export function IncidentsPage() {
  const { view } = useShell()
  const [tab, setTab] = useState<IncidentTab>('all')
  const [severity, setSeverity] = useState<Set<Severity>>(new Set())
  const [query, setQuery] = useState('')
  const counts = { active: 0, resolved: 0, failed: 0 }
  for (const i of view.incidents) counts[STATUS_GROUP[i.status]] += 1
  const q = query.trim().toLowerCase()
  const list = view.incidents
    .filter((i) => tab === 'all' || STATUS_GROUP[i.status] === tab)
    .filter((i) => !severity.size || severity.has(i.severity))
    .filter((i) => !q || `${i.id} ${i.trigger} ${i.rootCause ?? ''} ${i.affected.join(' ')}`.toLowerCase().includes(q))
    .sort((a, b) =>
      a.status === 'investigating' && b.status !== 'investigating'
        ? -1
        : b.status === 'investigating' && a.status !== 'investigating'
          ? 1
          : b.started - a.started,
    )

  return (
    <div className="page">
      <SectionHead
        title="Incidents"
        desc="Every failure the agent detected, what it found, what it did, and whether an independent check confirmed recovery."
      />
      <div className="filters">
        <TabBar
          label="Incident status"
          value={tab}
          onChange={setTab}
          items={[
            { id: 'all', label: 'All', count: view.incidents.length },
            { id: 'active', label: 'Active', count: counts.active },
            { id: 'resolved', label: 'Resolved', count: counts.resolved },
            { id: 'failed', label: 'Failed', count: counts.failed },
          ]}
        />
        <div className="chips" role="group" aria-label="Severity">
          {SEVERITIES.map((s) => (
            <button
              key={s}
              className={`chip ${severity.has(s) ? 'on' : ''}`}
              aria-pressed={severity.has(s)}
              onClick={() =>
                setSeverity((cur) => {
                  const next = new Set(cur)
                  if (next.has(s)) next.delete(s)
                  else next.add(s)
                  return next
                })
              }
            >
              {s}
            </button>
          ))}
        </div>
        <span className="grow" />
        <SearchInput value={query} onChange={setQuery} placeholder="Search incidents" />
      </div>
      <Panel flush>
        <IncidentTable
          incidents={list}
          projectId={view.id}
          empty={
            <EmptyState compact title={view.incidents.length ? 'No incidents match these filters' : 'No incidents yet'}>
              {view.incidents.length
                ? 'Clear a filter or the search to see more.'
                : view.kind === 'legacy'
                  ? 'Inject a failure from the Chaos console to watch the agent detect, diagnose, heal and verify.'
                  : 'When a health rule fails, the agent opens an incident here.'}
            </EmptyState>
          }
        />
      </Panel>
      <p className="dim small">
        Severity is derived from status and impact (escalated or service down = critical, healing = high, follow-up = medium,
        recovered = low). The agent itself does not assign one.
        {view.kind === 'legacy' ? ' TicketNest incidents are kept in agent memory and reset when the agent restarts.' : ''}
      </p>
    </div>
  )
}

export function IncidentDetailPage() {
  const { incidentId = '' } = useParams()
  const { view, legacy } = useShell()
  const incident = view.incidents.find((i) => i.id === incidentId)
  const summary = legacy?.incidents.find((i) => i.id === incidentId)

  if (!incident) {
    return (
      <div className="page">
        <Link className="back-link" to={`/p/${view.id}/incidents`}>
          ← All incidents
        </Link>
        <EmptyState icon={<Icon.Alert size={18} />} title="Incident not found">
          {incidentId} is not in this project’s incident history
          {view.kind === 'legacy' ? ' (TicketNest history resets when the agent restarts)' : ''}.
        </EmptyState>
      </div>
    )
  }

  return (
    <div className="page">
      <Link className="back-link" to={`/p/${view.id}/incidents`}>
        ← All incidents
      </Link>
      <div className="inc-head">
        <div className="title-block wrap-ok">
          <h2 className="mono">{incident.id}</h2>
          <StatusPill status={incident.status} />
          <SeverityTag severity={incident.severity} />
        </div>
        <p className="inc-title">{incident.rootCause ?? incident.trigger}</p>
        <div className="proj-meta">
          <span>Started {formatTimestamp(incident.started)}</span>
          <span>Duration {duration(incident)}</span>
          <span>Mode {incident.mode}</span>
          {incident.attempts ? (
            <span>
              Attempt {incident.attempts}
              {incident.maxAttempts ? `/${incident.maxAttempts}` : ''}
            </span>
          ) : null}
        </div>
      </div>

      <div className="grid-2-1">
        <div className="stack">
          <Panel title="Root cause" icon={<Icon.Spark size={15} />}>
            {incident.rootCause ? (
              <>
                <p>{incident.rootCause}</p>
                <div className="kvs">
                  {incident.confidence ? <KV label="Confidence">{incident.confidence}</KV> : null}
                  {incident.plannedAction ? <KV label="Planned action">{incident.plannedAction}</KV> : null}
                  <KV label="Trigger">{incident.trigger}</KV>
                </div>
              </>
            ) : (
              <p className="dim">
                {incident.status === 'investigating'
                  ? 'The agent is still collecting evidence with read-only tools…'
                  : 'No diagnosis was recorded for this incident.'}{' '}
                Trigger: {incident.trigger}
              </p>
            )}
          </Panel>
          <Panel title="Evidence" icon={<Icon.Doc size={15} />}>
            {incident.evidence.length ? (
              <ul className="evidence">
                {incident.evidence.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            ) : (
              <p className="dim">No evidence list was recorded with the diagnosis.</p>
            )}
            {incident.rawEvidence ? (
              <details className="raw">
                <summary>Raw Docker and health evidence sent to the model</summary>
                <pre>{JSON.stringify(incident.rawEvidence, null, 2)}</pre>
              </details>
            ) : null}
          </Panel>
          <Panel title="Actions" icon={<Icon.Box size={15} />}>
            {incident.actions.length ? (
              <ol className="steps-list">
                {incident.actions.map((a, i) => (
                  <li key={i}>
                    <code>{a.label}</code>
                    {a.outcome ? <span className="dim"> → {a.outcome}</span> : null}
                    {a.ts ? <span className="dim small"> · {new Date(a.ts * 1000).toLocaleTimeString()}</span> : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="dim">No state-changing action was taken.</p>
            )}
          </Panel>
          <Panel title="Timeline" icon={<Icon.Timeline size={15} />}>
            <ol className="tl">
              {incident.timeline.map((t, i) => (
                <li key={i} className={t.status ?? ''}>
                  <span className="mono dim">{new Date(t.ts * 1000).toLocaleTimeString([], { hour12: false })}</span>
                  <span className="tag">{t.kind}</span>
                  <span>{t.title}</span>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
        <div className="stack">
          <Panel title="Recovery verification" icon={<Icon.Proof size={15} />}>
            {incident.verification ? (
              <>
                <Pill tone={incident.verification.passed ? 'ok' : 'bad'}>
                  {incident.verification.verdict.toUpperCase()}
                </Pill>
                {incident.verification.why ? <p className="dim">{incident.verification.why}</p> : null}
                <ul className="checklist">
                  {incident.verification.checks.map((c) => (
                    <li key={c.label} className={c.ok ? 'ok' : 'bad'}>
                      {c.ok ? <Icon.Check size={14} /> : <Icon.Cross size={14} />}
                      <span>
                        <b>{c.label}</b>
                        {c.detail ? <span className="dim"> {c.detail}</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
                {incident.verification.at ? (
                  <p className="dim small">Checked {formatTimestamp(incident.verification.at)}</p>
                ) : null}
              </>
            ) : (
              <p className="dim">
                {incident.status === 'investigating'
                  ? 'Runs after the agent acts. Recovery is decided by this check, never by the model.'
                  : 'The verifier did not run (no action was taken).'}
              </p>
            )}
          </Panel>
          <Panel title="Affected services" icon={<Icon.Server size={15} />}>
            {incident.affected.length ? (
              <div className="chips-inline">
                {incident.affected.map((a) => (
                  <span className="tag" key={a}>
                    {a}
                  </span>
                ))}
              </div>
            ) : (
              <p className="dim">No service is named in the trigger or actions.</p>
            )}
          </Panel>
          {incident.handoff ? (
            <Panel title="Operator handoff" icon={<Icon.Alert size={15} />}>
              {incident.handoff.reason ? <p>{incident.handoff.reason}</p> : null}
              {incident.handoff.stillBroken ? <p className="dim">Still broken: {incident.handoff.stillBroken}</p> : null}
              {incident.handoff.next ? <p className="dim">Next steps: {incident.handoff.next}</p> : null}
              {incident.escalationReason ? <span className="tag">{incident.escalationReason}</span> : null}
            </Panel>
          ) : null}
          <OperatorEmailHistory
            incidentId={incident.id}
            incidentStatus={incident.status}
            projectId={view.id}
            projectKind={view.kind}
          />
          <Panel title="Timestamps" icon={<Icon.Clock size={15} />}>
            <div className="kvs">
              <KV label="Opened">{formatTimestamp(incident.started)}</KV>
              <KV label="Closed">{incident.ended ? formatTimestamp(incident.ended) : 'still open'}</KV>
              <KV label="Time to resolve">{duration(incident)}</KV>
            </div>
          </Panel>
        </div>
      </div>

      {legacy && summary && legacy.state ? (
        <Panel title="Agent run, phase by phase" icon={<Icon.Spark size={15} />}>
          <IncidentBody incident={summary} events={legacy.events} state={legacy.state} />
        </Panel>
      ) : null}
    </div>
  )
}

function OperatorEmailHistory({
  incidentId,
  incidentStatus,
  projectId,
  projectKind,
}: {
  incidentId: string
  incidentStatus: IncidentStatus
  projectId: string
  projectKind: 'legacy' | 'managed'
}) {
  const { toast } = useShell()
  const queryClient = useQueryClient()
  const needsOperator = incidentStatus === 'escalated' || incidentStatus === 'partial'
  const queryKey = ['incident-email-history', projectId, incidentId]
  const history = useQuery({
    queryKey,
    queryFn: () =>
      projectKind === 'managed'
        ? projectApi.incidentEmailHistory(projectId, incidentId)
        : agentApi.incidentEmailHistory(incidentId),
    enabled: needsOperator,
    refetchInterval: (query) => {
      if (
        query.state.data?.some(
          (delivery) =>
            delivery.email_status === 'PENDING' ||
            delivery.email_status === 'PROCESSING',
        )
      )
        return 1500
      return needsOperator &&
        !query.state.data?.length &&
        Date.now() - query.state.dataUpdatedAt < 20_000
        ? 1500
        : false
    },
  })
  const resend = useMutation({
    mutationFn: (emailId: string) =>
      projectKind === 'managed'
        ? projectApi.resendIncidentEmail(projectId, incidentId, emailId)
        : agentApi.resendIncidentEmail(incidentId, emailId),
    onSuccess: async () => {
      toast('Resend queued; delivery status will update here.')
      await queryClient.invalidateQueries({ queryKey })
    },
  })
  const deliveries = history.data ?? []

  if (!needsOperator) return null

  function confirmResend(delivery: EmailDelivery) {
    const confirmed = window.confirm(
      `Resend the report for incident ${incidentId} to ${delivery.recipient_email}?`,
    )
    if (confirmed) resend.mutate(delivery.id)
  }

  return (
    <Panel title="Email Delivery History" icon={<Icon.Alert size={15} />}>
      <div className="email-escalation-banner">
        <b>Human intervention required</b>
        <span>
          Nirvighnam could not fully resolve this incident. Email delivery is
          attempted automatically, and its status appears here; no manual send
          action is required.
        </span>
      </div>
      {history.isLoading ? <p className="dim">Loading email status…</p> : null}
      {history.isError ? (
        <p className="callout bad">
          Could not load email history: {history.error.message}
        </p>
      ) : null}
      {!history.isLoading && !history.isError && deliveries.length === 0 ? (
        <p className="dim">
          No email delivery record is available yet. The backend records the
          automatic attempt when the incident enters this state.
        </p>
      ) : null}
      {deliveries.map((delivery) => {
        const tone =
          delivery.email_status === 'SENT'
            ? 'ok'
            : delivery.email_status === 'FAILED'
              ? 'bad'
              : 'warn'
        return (
          <div className="email-delivery" key={delivery.id}>
            <div className="email-delivery-head">
              <Pill tone={tone}>{delivery.email_status}</Pill>
              <span className="dim small">
                Attempt {delivery.attempt_number} ·{' '}
                {formatTimestamp(delivery.triggered_at)}
              </span>
              <span className="grow" />
              {delivery.email_status !== 'PENDING' &&
              delivery.email_status !== 'PROCESSING' ? (
                <button
                  type="button"
                  className="btn sm"
                  disabled={resend.isPending}
                  onClick={() => confirmResend(delivery)}
                >
                  {resend.isPending ? 'Resending…' : 'Resend report'}
                </button>
              ) : null}
            </div>
            <div className="email-delivery-fields">
              <span>
                <b>Operator:</b>{' '}
                <a href={`mailto:${delivery.recipient_email}`}>
                  {delivery.recipient_email}
                </a>
              </span>
              <span>
                <b>Subject:</b> {delivery.subject}
              </span>
              <span>
                <b>Trigger reason:</b> {delivery.trigger_reason}
              </span>
              <span>
                <b>Attachments:</b>{' '}
                {delivery.pdf_filename ?? 'Audit PDF not generated'} ·{' '}
                {delivery.csv_filename ?? 'Incident CSV not generated'}
              </span>
              {delivery.sent_at ? (
                <span>
                  <b>SMTP accepted:</b> {formatTimestamp(delivery.sent_at)}
                </span>
              ) : null}
              {delivery.failure_stage || delivery.failure_reason ? (
                <span className="email-delivery-error">
                  <b>Failure:</b>{' '}
                  {delivery.failure_stage ? `${delivery.failure_stage} · ` : ''}
                  {delivery.failure_reason ?? 'Reason not available'}
                </span>
              ) : null}
              {delivery.email_status === 'SENT' ? (
                <small className="dim">
                  SENT means the SMTP server accepted the message; it does not
                  confirm inbox delivery.
                </small>
              ) : null}
            </div>
          </div>
        )
      })}
      {resend.isError ? (
        <p className="callout bad">
          Resend could not be queued: {resend.error.message}
        </p>
      ) : null}
    </Panel>
  )
}

/* ------------------------------------------------------------------ activity */

const ACTIVITY_KINDS: ActivityKind[] = ['thought', 'tool', 'policy', 'verify', 'incident', 'system']

function dayLabel(ts: number) {
  const d = new Date(ts * 1000)
  const today = new Date()
  const yesterday = new Date(Date.now() - 86_400_000)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })
}

export function ActivityPage() {
  const { view } = useShell()
  const [kinds, setKinds] = useState<Set<ActivityKind>>(new Set())
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(150)
  const [olostepQuestion, setOlostepQuestion] = useState(
    'Find the official Docker Compose documentation for health checks.',
  )
  const olostepLookup = useMutation({
    mutationFn: agentApi.olostepAnswer,
  })
  const counts = useMemo(() => {
    const c = Object.fromEntries(ACTIVITY_KINDS.map((k) => [k, 0])) as Record<ActivityKind, number>
    for (const e of view.activity) c[e.kind] += 1
    return c
  }, [view.activity])
  const q = query.trim().toLowerCase()
  const list = view.activity
    .filter((e) => !kinds.size || kinds.has(e.kind))
    .filter((e) => !q || `${e.title} ${e.incident ?? ''} ${e.rawType}`.toLowerCase().includes(q))
  const groups: Array<[string, typeof list]> = []
  for (const e of list.slice(0, limit)) {
    const label = dayLabel(e.ts)
    const last = groups.at(-1)
    if (last && last[0] === label) last[1].push(e)
    else groups.push([label, [e]])
  }

  return (
    <div className="page">
      <SectionHead
        title="Activity log"
        desc="Everything the agent observed, thought, called and decided, newest first. Expand an event for its input and result."
      />
      <Panel title="Olostep live lookup" icon={<Icon.Search size={15} />}>
        <p className="dim small olostep-help">
          Run a public documentation query to demonstrate the integration. Only this query is sent to Olostep; do not include
          private logs, source code, customer data, or secrets.
        </p>
        <form
          className="olostep-form"
          onSubmit={(event) => {
            event.preventDefault()
            const trimmed = olostepQuestion.trim()
            if (trimmed) olostepLookup.mutate(trimmed)
          }}
        >
          <input
            className="input"
            aria-label="Public documentation question"
            value={olostepQuestion}
            maxLength={500}
            onChange={(event) => setOlostepQuestion(event.target.value)}
          />
          <button
            className="btn primary"
            type="submit"
            disabled={!olostepQuestion.trim() || olostepLookup.isPending}
          >
            <Icon.Search size={14} />
            {olostepLookup.isPending ? 'Searching…' : 'Ask Olostep'}
          </button>
        </form>
        {olostepLookup.isError ? (
          <p className="bad small olostep-error" role="alert">
            {olostepLookup.error.message}
          </p>
        ) : null}
        {olostepLookup.data ? (
          olostepLookup.data.ok ? (
            <div className="olostep-result" aria-live="polite">
              <b>Answer</b>
              {typeof olostepLookup.data.data === 'string' ? (
                <p>{olostepLookup.data.data}</p>
              ) : (
                <pre>{JSON.stringify(olostepLookup.data.data, null, 2)}</pre>
              )}
              {olostepLookup.data.sources.length ? (
                <>
                  <b>Sources</b>
                  <ul>
                    {olostepLookup.data.sources
                      .filter((source) => /^https?:\/\//i.test(source))
                      .map((source) => (
                        <li key={source}>
                          <a href={source} target="_blank" rel="noreferrer">
                            {source}
                          </a>
                        </li>
                      ))}
                  </ul>
                </>
              ) : null}
            </div>
          ) : (
            <p className="bad small olostep-error" role="alert">
              {olostepLookup.data.error ?? 'Olostep lookup failed.'}
            </p>
          )
        ) : null}
      </Panel>
      <div className="filters">
        <div className="chips" role="group" aria-label="Event types">
          <button className={`chip ${kinds.size === 0 ? 'on' : ''}`} onClick={() => setKinds(new Set())}>
            All <span className="count">{view.activity.length}</span>
          </button>
          {ACTIVITY_KINDS.map((k) => (
            <button
              key={k}
              className={`chip ${kinds.has(k) ? 'on' : ''}`}
              aria-pressed={kinds.has(k)}
              onClick={() =>
                setKinds((cur) => {
                  const next = new Set(cur)
                  if (next.has(k)) next.delete(k)
                  else next.add(k)
                  return next
                })
              }
            >
              {KIND_META[k].label} <span className="count">{counts[k]}</span>
            </button>
          ))}
        </div>
        <span className="grow" />
        <SearchInput value={query} onChange={setQuery} placeholder="Search events" />
      </div>
      {groups.length === 0 ? (
        <Panel>
          <EmptyState compact icon={<Icon.Timeline size={18} />} title={view.activity.length ? 'No events match' : 'No activity yet'}>
            {view.activity.length
              ? 'Change the filters or search.'
              : 'Events stream in live from the agent while this page is open.'}
          </EmptyState>
        </Panel>
      ) : (
        groups.map(([label, events]) => (
          <section className="day" key={label}>
            <h3 className="day-h">
              {label} <span className="dim">· {events.length} events</span>
            </h3>
            <div className="panel act-list timeline">
              {events.map((e) => (
                <ActivityItem key={e.id} event={e} />
              ))}
            </div>
          </section>
        ))
      )}
      {list.length > limit ? (
        <button className="btn sm self-center" onClick={() => setLimit((n) => n + 150)}>
          Show older events ({list.length - limit} more)
        </button>
      ) : null}
      <p className="dim small">
        Durations are measured from a tool call to its result. Repeated system events (such as periodic health checks with the same
        result) are folded into one row.
        {view.kind === 'legacy' ? ' TicketNest events are streamed since this page opened.' : ''}
      </p>
    </div>
  )
}

/* ------------------------------------------------------------------ settings */

function RemoveManagedProject({ projectId, name }: { projectId: string; name: string }) {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const remove = useRemoveProject(() => navigate('/projects'))
  const onRemove = () => {
    if (!confirmRemoveProject(name, 'managed')) return
    setError(null)
    remove.mutate(
      { id: projectId, kind: 'managed' },
      { onError: (err) => setError(err instanceof Error ? err.message : 'Remove failed') },
    )
  }
  return (
    <Panel title="Danger zone" icon={<Icon.Gear size={15} />} className="danger">
      <div className="setting">
        <div>
          <b>Remove project</b>
          <p className="dim">Stops monitoring and forgets this project, its incidents and its access token.</p>
          {error ? <p className="bad-t">{error}</p> : null}
        </div>
        <button className="btn sm bad" onClick={onRemove} disabled={remove.isPending}>
          {remove.isPending ? 'Removing…' : 'Remove'}
        </button>
      </div>
    </Panel>
  )
}

export function SettingsPage() {
  const { managed, view } = useShell()
  if (managed) {
    return (
      <div className="page">
        <SectionHead title="Settings" desc="Recovery mode and the services the agent may restart." />
        <SettingsView key={managed.project.mode + managed.project.service_whitelist.join()} project={managed.project} projectId={view.id} />
        <ConnectionEvidence project={managed.project} incidents={managed.incidents} />
        <Panel title="Setup" icon={<Icon.Gear size={15} />}>
          <p className="dim">Re-run repository verification, Docker discovery and the live health check.</p>
          <div>
            <Link className="btn sm" to={`/p/${view.id}/setup`}>
              Open setup wizard
            </Link>
          </div>
        </Panel>
        <RemoveManagedProject projectId={view.id} name={managed.project.project_name} />
      </div>
    )
  }
  return (
    <div className="page">
      <SectionHead title="Settings" desc="Project details, agent autonomy, safety rules and the test environment." />
      <SettingsTab />
    </div>
  )
}

