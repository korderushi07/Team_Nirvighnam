import { Link } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { formatRelative } from '../lib/format'
import type { AgentMode, AgentState } from '../types/api'
import {
  INCIDENT_LABEL,
  cut,
  groupByAttempt,
  healthOf,
  incidentTitle,
  phaseViews,
} from './incident'
import {
  ApprovalCard,
  DiagnosisBlock,
  Outcome,
  PauseCard,
  PhaseStrip,
  latestDiagnosis,
  latestVerify,
} from './incidentUi'
import { useProjectContext } from './ProjectLayout'
import { Badge, Dot } from './ui'

export const MODES: Array<[AgentMode, string, string]> = [
  ['shadow', 'Observe', 'Investigates and reports. Never changes anything.'],
  ['approval', 'Ask first', 'Every change waits for your approval.'],
  ['autonomous', 'Autopilot', 'Safe, reversible fixes run on their own.'],
]

export function ModeSwitch({ state }: { state: AgentState | undefined }) {
  const { backend, toast } = useProjectContext()
  const setMode = useMutation({
    mutationFn: backend.setMode,
    onSuccess: backend.refresh,
    onError: (error) => toast(error.message),
  })
  return (
    <div className="seg" role="group" aria-label="Agent mode">
      {MODES.map(([id, label, hint]) => (
        <button
          key={id}
          title={hint}
          className={state?.mode === id ? 'on' : ''}
          disabled={!state || setMode.isPending}
          onClick={() => setMode.mutate(id)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

export function StatusCard({ state }: { state: AgentState | undefined }) {
  const { backend } = useProjectContext()
  const health = healthOf(state, backend.healthyText)
  const canary = state?.canary ?? []
  const slots = Array.from(
    { length: 20 },
    (_, index) => canary[canary.length - 20 + index],
  )
  const passed = canary.filter((c) => c.ok).length

  return (
    <div className="card status">
      <div className="status-top">
        <div>
          <div className={`status-word ${health.tone}`}>{health.label}</div>
          <p className="dim">{health.sub}</p>
        </div>
        <span className="dim mono">
          {canary.length ? `${passed}/${canary.length} checks passed` : ''}
        </span>
      </div>
      <div className="bars" aria-label="Last 20 health checks">
        {slots.map((slot, index) => (
          <span
            key={index}
            className={!slot ? 'empty' : slot.ok ? 'ok' : 'bad'}
            title={
              slot
                ? slot.ok
                  ? `ok${slot.latency_s != null ? ` · ${slot.latency_s}s` : ''}`
                  : (slot.error ?? 'failed')
                : ''
            }
          />
        ))}
      </div>
      <div className="metrics">
        {backend.metrics.map((metric) => (
          <div key={metric.label}>
            <span className="dim">{metric.label}</span>
            <b className={metric.tone ?? ''}>{metric.value}</b>
          </div>
        ))}
      </div>
    </div>
  )
}

export function ServicesCard({ state }: { state: AgentState | undefined }) {
  const containers = state?.containers
  const list =
    containers && !('error' in containers) ? Object.entries(containers) : []
  return (
    <div className="card">
      <div className="card-h">Services</div>
      {list.length === 0 ? (
        <div className="row dim">
          {state ? 'Status unavailable' : 'Loading…'}
        </div>
      ) : (
        list.map(([name, c]) => {
          const tone =
            c.state === 'running' ? 'ok' : c.state === 'paused' ? 'warn' : 'bad'
          return (
            <div className="row" key={name}>
              <Dot tone={tone} />
              <span>{name}</span>
              <span className="grow" />
              {c.state !== 'running' ? (
                <Badge tone={tone}>{c.state}</Badge>
              ) : null}
              <span className="dim mono">{c.restarts ?? 0} restarts</span>
            </div>
          )
        })
      )}
    </div>
  )
}

export function IncidentCard({ state }: { state: AgentState | undefined }) {
  const { events, project, backend } = useProjectContext()
  const incident = state?.incident ?? null
  const detail = backend.useIncidentDetail(
    incident?.id ?? '',
    Boolean(incident),
  )

  if (!state) return <div className="card pad dim">Loading…</div>
  if (!incident) {
    const symptom = state.watcher.symptom
    return (
      <div className="card empty-card">
        <span className="empty-icon">
          <Dot tone="ok" />
        </span>
        <b>No incidents</b>
        <p className="dim">
          {symptom
            ? `Watcher sees: ${symptom}`
            : 'The agent is watching. Anything that breaks shows up here.'}
        </p>
      </div>
    )
  }

  const [tone, label] = INCIDENT_LABEL[incident.status]
  const incidentEvents = events.filter(
    (event) => event.incident === incident.id,
  )
  const groups = groupByAttempt(incidentEvents)
  const last =
    [...groups.keys()]
      .filter((n) => n > 0)
      .sort((a, b) => a - b)
      .at(-1) ?? 0
  const closed = incident.status !== 'investigating'
  const approvals = state.approvals.filter((a) => a.incident === incident.id)
  const views = phaseViews(groups.get(last) ?? [], closed, approvals.length > 0)
  const diagnosis = latestDiagnosis(detail)
  const pause =
    state.pause && state.pause.incident === incident.id ? state.pause : null
  const verify = latestVerify(incidentEvents)

  return (
    <div className="card">
      <div className="card-h">
        <Dot tone={tone} live={!closed} />
        {incident.id}
        <Badge tone={tone}>{label}</Badge>
        <span className="grow" />
        <span className="dim">{formatRelative(incident.started)}</span>
      </div>
      <div className="card-b stack">
        <b className="incident-title">
          {cut(incidentTitle(incident, diagnosis), 200)}
        </b>
        {diagnosis ? (
          <DiagnosisBlock diagnosis={diagnosis} hideCause />
        ) : (
          <p className="dim">Collecting evidence with read-only tools…</p>
        )}
        <PhaseStrip views={views} />
        {pause ? <PauseCard pause={pause} /> : null}
        {approvals.map((approval) => (
          <ApprovalCard
            key={approval.id}
            approval={approval}
            timeoutSeconds={state.approval_timeout_s}
          />
        ))}
        <Outcome
          incident={incident}
          detail={detail}
          verifyWhy={String(verify?.why ?? '')}
        />
        <div className="card-foot">
          <span className="dim">
            Attempt {incident.attempt}/{incident.max_attempts} ·{' '}
            {incident.actions} action{incident.actions === 1 ? '' : 's'}
          </span>
          <Link to={`/p/${project.id}/incidents`} className="link">
            Full details →
          </Link>
        </div>
      </div>
    </div>
  )
}

/** Mode switch + "Investigate now" for the TicketNest healer. */
export function LegacyToolbar() {
  const { state, toast, backend } = useProjectContext()
  const investigate = useMutation({
    mutationFn: backend.investigate,
    onSuccess: backend.refresh,
  })
  return (
    <div className="toolbar">
      <div className="toolbar-l">
        <span className="dim">Agent</span>
        <ModeSwitch state={state} />
      </div>
      <span className="grow" />
      <button
        className="btn sm primary"
        disabled={investigate.isPending || state?.busy}
        onClick={() =>
          investigate.mutate(undefined, {
            onSuccess: () => toast('Investigation started'),
            onError: () => toast('Could not start an investigation'),
          })
        }
      >
        {state?.busy ? 'Investigating…' : 'Investigate now'}
      </button>
    </div>
  )
}

export function Overview() {
  const { state, toast, backend } = useProjectContext()
  const investigate = useMutation({
    mutationFn: backend.investigate,
    onSuccess: backend.refresh,
  })

  return (
    <div className="stack gap">
      <div className="toolbar">
        <div className="toolbar-l">
          <span className="dim">Agent</span>
          <ModeSwitch state={state} />
        </div>
        <button
          className="btn"
          disabled={investigate.isPending || state?.busy}
          onClick={() =>
            investigate.mutate(undefined, {
              onSuccess: () => toast('Investigation started'),
              onError: () => toast('Could not start an investigation'),
            })
          }
        >
          {state?.busy ? 'Investigating…' : 'Investigate now'}
        </button>
      </div>

      <div className="split">
        <div className="stack gap">
          <StatusCard state={state} />
          <IncidentCard state={state} />
        </div>
        <div className="stack gap">
          {backend.sidePanel ?? <ServicesCard state={state} />}
        </div>
      </div>
    </div>
  )
}
