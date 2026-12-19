/**
 * One normalized view of a project, built from whichever backend owns it:
 *  - "legacy": the TicketNest healer (/state, /events, /incidents)
 *  - "managed": a registered project (/projects/{id}/state, /events)
 * Every number here comes from those payloads. Nothing is synthesized: when a
 * field is not reported the value is null and the UI shows "unavailable".
 */
import { readString, toRecord } from '../lib/format'
import type {
  AgentEvent,
  AgentMode,
  AgentState,
  IncidentDetail,
  IncidentStatus,
  IncidentSummary,
  ManagedProject,
  ProjectEvent,
  ProjectHealth,
  ProjectIncident,
} from '../types/api'
import type { Tone } from './incident'

export type ProjectKind = 'legacy' | 'managed'
export type ServiceHealth = 'healthy' | 'degraded' | 'down' | 'unknown'

export type ServiceRow = {
  name: string
  container: string | null
  state: string
  health: ServiceHealth
  dockerHealth: string | null
  restarts: number | null
  httpStatus: number | null
  latencyMs: number | null
  endpoint: string | null
  problems: string[]
  allowlisted: boolean | null
  runtime: string | null
  database: string | null
  checkedAt: number | null
}

export type CheckPoint = {
  ts: number
  ok: boolean
  latencyMs: number | null
  note: string | null
}

export type Severity = 'critical' | 'high' | 'medium' | 'low'

export type VerificationView = {
  passed: boolean
  verdict: string
  at: number | null
  why: string
  checks: Array<{ label: string; ok: boolean; detail: string }>
}

export type IncidentView = {
  id: string
  status: IncidentStatus
  severity: Severity
  trigger: string
  mode: AgentMode
  started: number
  ended: number | null
  rootCause: string | null
  confidence: string | null
  plannedAction: string | null
  evidence: string[]
  actions: Array<{ ts: number | null; label: string; outcome: string | null }>
  affected: string[]
  verification: VerificationView | null
  handoff: { reason: string; stillBroken: string; next: string } | null
  timeline: Array<{ ts: number; kind: string; title: string; status?: string }>
  attempts: number
  maxAttempts: number | null
  escalationReason: string | null
  rawEvidence: unknown
}

export type ActivityKind =
  'thought' | 'tool' | 'policy' | 'verify' | 'incident' | 'system'

export type ActivityEvent = {
  id: string
  ts: number
  firstTs: number
  kind: ActivityKind
  rawType: string
  title: string
  detail: unknown
  incident: string | null
  durationMs: number | null
  output: { title: string; detail: unknown } | null
  count: number
  tone: Tone
}

export type PendingApproval = {
  id: string
  incident: string
  action: string
  reason: string
  ts: number
  timeoutS: number
}

export type ProjectView = {
  kind: ProjectKind
  id: string
  name: string
  url: string
  repository: string | null
  environment: string
  mode: AgentMode | null
  health: { tone: Tone; label: string; sub: string }
  services: ServiceRow[]
  checks: CheckPoint[]
  checkSource: string
  incidents: IncidentView[]
  activity: ActivityEvent[]
  approvals: PendingApproval[]
  agent: {
    model: string | null
    provider: string | null
    ready: boolean | null
    error: string | null
    busy: boolean
    stepThrough: boolean | null
    rules: Array<[string, string]>
    allowedActions: string[]
    breaker: { tripped: boolean; service: string; reason: string; at: number } | null
  }
  queue: { depth: number; dead: number } | null
  orders: number | null
  watcher: string | null
  lastActivity: number | null
}

/* ------------------------------------------------------------------ small helpers */



const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
}

export function severityRank(severity: Severity) {
  return SEVERITY_ORDER[severity]
}

/**
 * The backends do not assign a severity. It is derived from real fields only:
 * escalated or a service down → critical, still healing → high,
 * follow-up needed → medium, verified recovery → low.
 */
export function deriveSeverity(status: IncidentStatus, trigger: string): Severity {
  if (status === 'escalated') return 'critical'
  if (/exited|dead|down|unreachable|connectionerror/i.test(trigger) && status === 'investigating')
    return 'critical'
  if (status === 'investigating') return 'high'
  if (status === 'partial') return 'medium'
  return 'low'
}

export const SEVERITY_TONE: Record<Severity, Tone> = {
  critical: 'bad',
  high: 'warn',
  medium: 'info',
  low: '',
}

function servicesMentioned(text: string, names: string[]): string[] {
  const lower = text.toLowerCase()
  return names.filter((name) =>
    new RegExp(`(^|[^a-z0-9_-])${name.toLowerCase()}([^a-z0-9_-]|$)`).test(lower),
  )
}

function toneFor(rawType: string, title: string): Tone {
  if (rawType === 'error' || /\b(block|fail|failed|denied|error|unreachable)\b/i.test(title))
    return 'bad'
  if (/\b(recovered|passed|verified|healthy|allow|approved|connected)\b/i.test(title))
    return 'ok'
  if (rawType === 'approval' || /\b(approve|waiting|partial)\b/i.test(title)) return 'warn'
  return ''
}

/* ------------------------------------------------------------------ activity */

const KIND_OF: Record<string, ActivityKind> = {
  thought: 'thought',
  diagnose: 'thought',
  diagnosis: 'thought',
  tool: 'tool',
  act: 'tool',
  result: 'tool',
  policy: 'policy',
  approval: 'policy',
  verify: 'verify',
  incident: 'incident',
  report: 'incident',
}

export function activityKind(rawType: string): ActivityKind {
  return KIND_OF[rawType] ?? 'system'
}

type RawEvent = {
  id: number
  ts: number
  type: string
  title: string
  detail: unknown
  incident: string | null
}

/** Pairs tool calls with their results (duration + output) and folds repeated system events. */
export function buildActivity(raw: RawEvent[]): ActivityEvent[] {
  const out: ActivityEvent[] = []
  const openTool = new Map<string, ActivityEvent>()
  for (const event of raw) {
    if (event.type === 'step') continue
    const scope = event.incident ?? '_'
    if (event.type === 'result') {
      const pending = openTool.get(scope)
      if (pending && !pending.output) {
        pending.output = { title: event.title, detail: event.detail }
        pending.durationMs = Math.max(0, Math.round((event.ts - pending.ts) * 1000))
        if (toneFor('result', event.title) === 'bad') pending.tone = 'bad'
        openTool.delete(scope)
        continue
      }
    }
    const kind = activityKind(event.type)
    const last = out.at(-1)
    if (
      kind === 'system' &&
      last &&
      last.kind === 'system' &&
      last.rawType === event.type &&
      last.title === event.title
    ) {
      last.count += 1
      last.ts = event.ts
      last.detail = event.detail
      continue
    }
    const item: ActivityEvent = {
      id: String(event.id),
      ts: event.ts,
      firstTs: event.ts,
      kind,
      rawType: event.type,
      title: event.title,
      detail: event.detail,
      incident: event.incident,
      durationMs: null,
      output: null,
      count: 1,
      tone: toneFor(event.type, event.title),
    }
    if (event.type === 'tool') openTool.set(scope, item)
    out.push(item)
  }
  return out.reverse()
}

/* ------------------------------------------------------------------ legacy (TicketNest) */

function legacyVerification(
  detail: IncidentDetail | undefined,
  events: AgentEvent[],
  incidentId: string,
): VerificationView | null {
  const verify = [...events]
    .reverse()
    .find(
      (e) =>
        e.incident === incidentId &&
        e.type === 'step' &&
        e.phase === 'verify' &&
        e.status !== 'running' &&
        e.detail,
    )
  const lastVerdict = [...(detail?.attempts ?? [])]
    .reverse()
    .map((a) => (typeof a.verdict === 'string' ? a.verdict : ''))
    .find(Boolean)
  if (!verify && !lastVerdict) return null
  const record = toRecord(verify?.detail)
  const checks = toRecord(record.checks)
  const journeys = toRecord(checks.journeys)
  const verdict = readString(record.verdict) || lastVerdict || 'unknown'
  const list: VerificationView['checks'] = []
  if (journeys.runs != null) {
    list.push({
      label: `Customer journeys (${String(checks.canary_window_s ?? '?')}s window)`,
      ok: Number(journeys.passed) === Number(journeys.runs) && Number(journeys.runs) > 0,
      detail: `${String(journeys.passed)}/${String(journeys.runs)} passed`,
    })
  }
  if (checks.queue_depth != null) {
    list.push({
      label: 'Queue drained',
      ok: Number(checks.queue_depth) === 0,
      detail: `${String(checks.queue_depth)} waiting · ${String(checks.dead_letter_depth ?? 0)} dead-letter`,
    })
  }
  if (Array.isArray(checks.stuck_orders)) {
    list.push({
      label: 'No stuck orders',
      ok: checks.stuck_orders.length === 0,
      detail: `${checks.stuck_orders.length} stuck`,
    })
  }
  if (Array.isArray(checks.duplicate_tickets)) {
    list.push({
      label: 'No duplicate tickets',
      ok: checks.duplicate_tickets.length === 0,
      detail: `${checks.duplicate_tickets.length} duplicates`,
    })
  }
  return {
    passed: verdict === 'recovered' || verdict === 'partial',
    verdict,
    at: verify?.ts ?? null,
    why: readString(record.why),
    checks: list,
  }
}

export function legacyIncident(
  summary: IncidentSummary,
  detail: IncidentDetail | undefined,
  events: AgentEvent[],
  serviceNames: string[],
): IncidentView {
  const attempts = detail?.attempts ?? []
  const diagnosis = [...attempts]
    .reverse()
    .map((a) => toRecord(a.diagnosis))
    .find((d) => readString(d.root_cause))
  const handoff = toRecord(detail?.handoff)
  const actions = attempts
    .filter((a) => a.action)
    .map((a) => ({
      ts: a.end ?? null,
      label: String(a.action),
      outcome: typeof a.verdict === 'string' ? a.verdict : null,
    }))
  const timeline: IncidentView['timeline'] = [
    { ts: summary.started, kind: 'incident', title: `Opened: ${summary.trigger}` },
    ...attempts.flatMap((a) =>
      a.phases.map((p) => ({
        ts: p.ts,
        kind: p.phase,
        title: p.title,
        status: p.status,
      })),
    ),
  ]
  if (summary.ended)
    timeline.push({ ts: summary.ended, kind: 'incident', title: `Closed as ${summary.status}` })
  const text = [summary.trigger, ...actions.map((a) => a.label), readString(diagnosis?.root_cause)].join(' ')
  return {
    id: summary.id,
    status: summary.status,
    severity: deriveSeverity(summary.status, summary.trigger),
    trigger: summary.trigger,
    mode: summary.mode,
    started: summary.started,
    ended: summary.ended,
    rootCause: readString(diagnosis?.root_cause) || readString(handoff.root_cause_hypothesis) || null,
    confidence: diagnosis?.confidence == null ? null : String(diagnosis.confidence),
    plannedAction: readString(diagnosis?.planned_action) || null,
    evidence: Array.isArray(diagnosis?.evidence) ? diagnosis.evidence.map(String) : [],
    actions,
    affected: servicesMentioned(text, serviceNames),
    verification: legacyVerification(detail, events, summary.id),
    handoff: detail?.handoff
      ? {
          reason: readString(handoff.root_cause_hypothesis) || readString(handoff.summary),
          stillBroken: readString(handoff.still_broken),
          next: Array.isArray(handoff.suggested_operator_steps)
            ? handoff.suggested_operator_steps.map(String).join(' · ')
            : readString(handoff.next_steps_for_operator),
        }
      : null,
    timeline: timeline.sort((a, b) => a.ts - b.ts),
    attempts: summary.attempt,
    maxAttempts: summary.max_attempts,
    escalationReason: summary.escalation_reason ?? null,
    rawEvidence: null,
  }
}

export function legacyServices(state: AgentState | undefined): ServiceRow[] {
  const containers = state?.containers
  if (!containers || 'error' in containers) return []
  return Object.entries(containers).map(([name, c]) => ({
    name,
    container: `tn-${name}`,
    state: c.state,
    health:
      c.state === 'running' ? 'healthy' : c.state === 'paused' || c.state === 'restarting' ? 'degraded' : 'down',
    dockerHealth: null,
    restarts: c.restarts ?? null,
    httpStatus: null,
    latencyMs: null,
    endpoint: null,
    problems: c.error ? [c.error] : [],
    allowlisted: null,
    runtime: null,
    database: null,
    checkedAt: state?.canary.at(-1)?.ts ?? null,
  }))
}

export function legacyChecks(state: AgentState | undefined): CheckPoint[] {
  return (state?.canary ?? []).map((c) => ({
    ts: c.ts,
    ok: c.ok,
    latencyMs: c.latency_s == null ? null : Math.round(c.latency_s * 1000),
    note: c.ok ? null : (c.error ?? c.step ?? 'failed'),
  }))
}

/* ------------------------------------------------------------------ managed projects */

export function managedServices(project: ManagedProject, health: ProjectHealth | null): ServiceRow[] {
  const names = new Set([
    ...project.discovered_services.map((s) => s.service),
    ...(health?.services ?? []).map((s) => s.service),
  ])
  return [...names].map((name) => {
    const observed = health?.services.find((s) => s.service === name)
    const discovered = project.discovered_services.find((s) => s.service === name)
    const container = observed?.container ?? discovered
    const http = observed?.http
    const running = container?.state === 'running'
    const health_: ServiceHealth = !observed
      ? running
        ? 'unknown'
        : container
          ? 'down'
          : 'unknown'
      : observed.healthy
        ? 'healthy'
        : running
          ? 'degraded'
          : 'down'
    return {
      name,
      container: container?.container_name ?? container?.container_id ?? null,
      state: container?.state ?? 'unknown',
      health: health_,
      dockerHealth: container?.health ?? null,
      restarts: container?.restarts ?? null,
      httpStatus: http?.status_code ?? null,
      latencyMs: http?.latency_ms ?? null,
      endpoint: project.health_endpoints[name] ?? null,
      problems: http?.problems ?? (http?.error ? [http.error] : []),
      allowlisted: project.service_whitelist.includes(name),
      runtime: http?.application?.runtime ?? http?.application?.framework ?? null,
      database: http?.database
        ? [http.database.engine, http.database.status].filter(Boolean).join(': ')
        : null,
      checkedAt: health?.checked_at ?? null,
    }
  })
}

function healthPoint(h: ProjectHealth): CheckPoint {
  const latencies = h.services
    .map((s) => s.http.latency_ms)
    .filter((v): v is number => typeof v === 'number')
  const failing = h.services.filter((s) => !s.healthy).map((s) => s.service)
  return {
    ts: h.checked_at,
    ok: h.healthy,
    latencyMs: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null,
    note: h.healthy ? null : failing.length ? `Failing: ${failing.join(', ')}` : (h.docker.error ?? 'failed'),
  }
}

/** health_history plus the health events still in the event log, de-duplicated by check time. */
export function managedChecks(history: ProjectHealth[], events: ProjectEvent[]): CheckPoint[] {
  const byTs = new Map<number, CheckPoint>()
  for (const event of events) {
    if (event.type !== 'health') continue
    const data = toRecord(event.data)
    if (typeof data.checked_at === 'number' && Array.isArray(data.services)) {
      byTs.set(data.checked_at, healthPoint(data as unknown as ProjectHealth))
    }
  }
  for (const h of history) byTs.set(h.checked_at, healthPoint(h))
  return [...byTs.values()].sort((a, b) => a.ts - b.ts)
}

export function managedIncident(incident: ProjectIncident, serviceNames: string[]): IncidentView {
  const diagnosis = incident.diagnosis ?? null
  const timeline = (incident.timeline ?? []).map((t) => ({ ts: t.ts, kind: t.type, title: t.title }))
  const actions: IncidentView['actions'] = (incident.timeline ?? [])
    .filter((t) => t.type === 'act' || t.type === 'policy' || t.type === 'approval')
    .map((t) => ({ ts: t.ts, label: t.title, outcome: null }))
  if (incident.proposal && !actions.length) {
    actions.push({
      ts: null,
      label: `Proposed ${incident.proposal.tool}(${Object.values(incident.proposal.args).join(', ')})`,
      outcome: null,
    })
  }
  const verifier = incident.verifier
  const text = [incident.trigger, incident.proposal?.args.service ?? ''].join(' ')
  return {
    id: incident.id,
    status: incident.status,
    severity: deriveSeverity(incident.status, incident.trigger),
    trigger: incident.trigger,
    mode: incident.mode,
    started: incident.started,
    ended: incident.ended,
    rootCause: diagnosis?.root_cause ?? null,
    confidence: diagnosis?.confidence == null ? null : String(diagnosis.confidence),
    plannedAction: diagnosis?.planned_action ?? null,
    evidence: diagnosis?.evidence ?? [],
    actions,
    affected: servicesMentioned(text, serviceNames),
    verification: verifier
      ? {
          passed: verifier.passed,
          verdict: verifier.passed ? 'passed' : 'failed',
          at: verifier.checked_at,
          why: '',
          checks: [
            ...(verifier.checks?.docker_connected != null
              ? [{ label: 'Docker Engine reachable', ok: Boolean(verifier.checks.docker_connected), detail: '' }]
              : []),
            ...(verifier.checks?.services ?? []).map((s) => ({
              label: s.service,
              ok: s.passed,
              detail: `container ${s.container_running ? 'running' : 'not running'} · health ${s.container_health} · HTTP ${s.http_status ?? 'failed'}`,
            })),
          ],
        }
      : null,
    handoff: incident.handoff
      ? {
          reason: incident.handoff.reason ?? '',
          stillBroken: incident.handoff.still_broken ?? '',
          next: incident.handoff.next_steps_for_operator ?? '',
        }
      : null,
    timeline,
    attempts: Array.isArray((incident as { attempts?: unknown[] }).attempts)
      ? ((incident as { attempts?: unknown[] }).attempts?.length ?? 0)
      : 0,
    maxAttempts: null,
    escalationReason: incident.escalation_reason ?? null,
    rawEvidence: incident.evidence ?? null,
  }
}

export function managedHealth(
  project: ManagedProject,
  health: ProjectHealth | null,
  incidents: ProjectIncident[],
): ProjectView['health'] {
  if (project.restart_breaker?.tripped)
    return { tone: 'bad', label: 'Restarts paused', sub: project.restart_breaker.reason }
  const live = incidents.find((i) => i.status === 'investigating')
  if (live) return { tone: 'warn', label: 'Healing', sub: `Agent is working on ${live.id}` }
  if (project.monitoring_status === 'not_started')
    return { tone: '', label: 'Setup required', sub: 'Monitoring is not enabled yet' }
  if (!health) return { tone: '', label: 'Checking', sub: 'No health observation yet' }
  if (health.healthy) return { tone: 'ok', label: 'Healthy', sub: 'All configured health checks pass' }
  const failing = health.services.filter((s) => !s.healthy).map((s) => s.service)
  const n = project.consecutive_failures ?? 0
  return {
    tone: 'bad',
    label: 'Failing',
    sub: `${failing.join(', ') || 'checks'} failing${n ? ` · ${n} checks in a row` : ''}`,
  }
}

export function managedActivity(events: ProjectEvent[]): ActivityEvent[] {
  return buildActivity(
    events.map((e) => {
      const data = toRecord(e.data)
      return {
        id: e.id,
        ts: e.ts,
        type: e.type,
        title: e.title,
        detail: e.data,
        incident: readString(data.incident) || null,
      }
    }),
  )
}

/* ------------------------------------------------------------------ derived stats */

export function uptime(checks: CheckPoint[]): number | null {
  if (!checks.length) return null
  return checks.filter((c) => c.ok).length / checks.length
}

export function avgLatency(checks: CheckPoint[]): number | null {
  const values = checks.map((c) => c.latencyMs).filter((v): v is number => v != null)
  if (!values.length) return null
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length)
}

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]
}

export function mttr(incidents: IncidentView[]): number | null {
  const done = incidents.filter((i) => i.status === 'recovered' && i.ended)
  if (!done.length) return null
  return done.reduce((sum, i) => sum + ((i.ended ?? i.started) - i.started), 0) / done.length
}

export function formatPct(value: number | null, digits = 1): string {
  return value == null ? '–' : `${(value * 100).toFixed(digits)}%`
}

export function formatMs(value: number | null): string {
  if (value == null) return '–'
  return value >= 1000 ? `${(value / 1000).toFixed(2)}s` : `${value}ms`
}

export function spanLabel(checks: CheckPoint[]): string {
  if (checks.length < 2) return `${checks.length} check${checks.length === 1 ? '' : 's'}`
  const seconds = checks[checks.length - 1].ts - checks[0].ts
  const span =
    seconds < 120 ? `${Math.round(seconds)}s` : seconds < 7200 ? `${Math.round(seconds / 60)}m` : `${(seconds / 3600).toFixed(1)}h`
  return `${checks.length} checks · ${span}`
}

export const STATUS_GROUP: Record<IncidentStatus, 'active' | 'resolved' | 'failed'> = {
  investigating: 'active',
  recovered: 'resolved',
  partial: 'resolved',
  escalated: 'failed',
}
