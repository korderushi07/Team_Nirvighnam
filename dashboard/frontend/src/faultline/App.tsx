/* eslint-disable react-refresh/only-export-components */
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type {
  AgentEvent,
  AgentState,
  IncidentDetail,
  IncidentSummary,
} from '../types/api'

const icons: Record<string, ReactNode> = {
  mark: (
    <>
      <path d="M3 12h4l3-7 4 14 3-7h4" />
      <path d="M5 5h2m10 14h2" />
    </>
  ),
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  bolt: <path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z" />,
  reset: (
    <>
      <path d="M3 12a9 9 0 1 1 3 7M3 12V5m0 7h7" />
    </>
  ),
  history: (
    <>
      <path d="M3 12a9 9 0 1 1 3 7M3 12V5m0 7h7m2-5v5l3 2" />
    </>
  ),
  chevron: <path d="m9 6 6 6-6 6" />,
  check: <path d="m5 12 4 4L19 6" />,
  x: <path d="m6 6 12 12M18 6 6 18" />,
  activity: <path d="M2 12h5l3-7 4 14 3-7h5" />,
  box: (
    <>
      <path d="m12 3 9 5v8l-9 5-9-5V8l9-5Zm0 9 9-4m-9 4L3 8m9 4v9" />
    </>
  ),
  queue: <path d="M4 6h16M4 12h12M4 18h8" />,
  warning: (
    <>
      <path d="m12 3 10 17H2L12 3Z" />
      <path d="M12 9v4m0 3h.01" />
    </>
  ),
  bars: <path d="M4 20h16M7 16v-4m5 4V6m5 10V9" />,
  report: (
    <>
      <path d="M6 3h8l4 4v14H6V3Zm8 0v5h4M9 12h6m-6 4h6" />
    </>
  ),
  radar: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4" />
      <path d="m12 12 7-7" />
    </>
  ),
  terminal: <path d="m4 6 6 6-6 6m9 0h7" />,
  shield: <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />,
  down: <path d="m6 9 6 6 6-6" />,
  arrow: <path d="M4 12h15m-6-6 6 6-6 6" />,
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>
  ),
  dash: <path d="M5 12h14" />,
}
export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      {icons[name] || icons.activity}
    </svg>
  )
}

const label = 'font-mono text-[12px] font-medium tracking-[.075em] uppercase'
const button =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-strong bg-raised px-3 text-sm font-medium hover:bg-[#272727] active:bg-[#333] disabled:cursor-not-allowed disabled:opacity-55'
const panel = 'rounded-[14px] border border-line bg-surface'
const modes = ['Shadow', 'Approval', 'Autonomous'] as const
const modeHelp = [
  'Watches and reports, takes no action.',
  'Proposes actions and waits for approval.',
  'Acts on its own within policy.',
]
const steps = ['detect', 'diagnose', 'policy', 'act', 'verify'] as const
type Status =
  'investigating' | 'recovered' | 'partial' | 'escalated' | 'failing' | 'ok'
type Stage = 'running' | 'ok' | 'failed' | 'blocked' | 'skipped'
type Replay = { id: string; title: string }
type Incident = {
  id: string
  status: Status
  trigger: string
  first_failure: number
  ended?: number
  brief: string
  hypothesis?: string
  confidence?: number
  evidence?: string[]
  steps?: string[]
  proposed_replays?: Replay[]
}
type Sample = { latency_s: number; error?: string; step: string }
export type StreamEvent = {
  id: number
  ts: number
  type: string
  title: string
  detail?: string
  decision?: 'ALLOW' | 'BLOCK'
}
type Approval = {
  id: string
  tool: string
  args: unknown
  reason: string
  ts: number
}
type Pause = { deadline: number; reason: string }
export type State = {
  mode: string
  llm: string
  llm_ok: boolean
  llm_error?: string
  step_through: boolean
  journey: { status: 'failing' | 'ok'; consecutive_failures: number }
  canary: Sample[]
  containers: { name: string; state: string; restarts: number }[]
  queue: { depth?: number; dead_letter?: number; error?: string }
  orders: { ticket_status?: Record<string, number>; error?: string }
  incidents: Incident[]
  attempt: { n: number; max_attempts: number; stages: Stage[] }
  approvals: Approval[]
  approval_timeout_s: number
  pause?: Pause
  code_hash?: string
  policy_rules?: unknown[]
}

type LiveIncidentDetail = {
  incident: IncidentSummary
  detail?: IncidentDetail
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {}
}

function adaptLiveState(
  raw: AgentState,
  incidents: IncidentSummary[],
  details: LiveIncidentDetail[],
): State {
  const latest = raw.canary.at(-1)
  const detailById = new Map(
    details.map(({ incident, detail }) => [incident.id, detail]),
  )
  const incidentList = [...incidents].reverse().map((incident) => {
    const detail = detailById.get(incident.id)
    const handoff = asRecord(detail?.handoff)
    const proposedReplays = Array.isArray(handoff.proposed_replays)
      ? handoff.proposed_replays
          .map((item) => asRecord(item))
          .filter((item) => typeof item.job_id === 'string')
          .map((item) => ({
            id: item.job_id as string,
            title: `Replay job ${item.job_id}`,
          }))
      : []
    return {
      id: incident.id,
      status: incident.status,
      trigger: incident.trigger,
      first_failure: incident.first_failure,
      ended: incident.ended ?? undefined,
      brief: detail?.brief ?? '',
      hypothesis:
        typeof handoff.root_cause_hypothesis === 'string'
          ? handoff.root_cause_hypothesis
          : undefined,
      confidence:
        typeof handoff.confidence === 'number'
          ? Math.round(handoff.confidence * 100)
          : undefined,
      evidence: Array.isArray(handoff.evidence)
        ? handoff.evidence.map(String)
        : undefined,
      steps: Array.isArray(handoff.suggested_operator_steps)
        ? handoff.suggested_operator_steps.map(String)
        : undefined,
      proposed_replays: proposedReplays,
    }
  })
  const containers =
    'error' in raw.containers
      ? []
      : Object.entries(raw.containers).map(([name, container]) => ({
          name,
          state: container.state,
          restarts: container.restarts ?? 0,
        }))
  const orders = Array.isArray(raw.orders)
    ? Object.fromEntries(raw.orders.map((row) => [row.ticket_status, row.n]))
    : undefined
  const stages: Stage[] =
    raw.incident?.status === 'investigating'
      ? ['ok', 'ok', 'ok', 'running', 'skipped']
      : raw.incident
        ? ['ok', 'ok', 'ok', 'ok', 'ok']
        : ['skipped', 'skipped', 'skipped', 'skipped', 'skipped']

  return {
    mode: raw.mode,
    llm: raw.llm,
    llm_ok: raw.llm_ok ?? false,
    llm_error: raw.llm_error ?? undefined,
    step_through: raw.step_through,
    journey: {
      status: latest?.ok ? 'ok' : 'failing',
      consecutive_failures: raw.consecutive_failures,
    },
    canary: raw.canary.map((result) => ({
      latency_s: result.ok ? 0.22 : 5,
      error: result.error,
      step: result.step ?? 'customer journey',
    })),
    containers,
    queue:
      'error' in raw.queue
        ? { error: raw.queue.error }
        : { depth: raw.queue.depth, dead_letter: raw.queue.dead_letter },
    orders:
      orders !== undefined
        ? { ticket_status: orders }
        : { error: 'error' in raw.orders ? raw.orders.error : 'Unavailable' },
    incidents: incidentList,
    attempt: {
      n: raw.incident?.attempt ?? 0,
      max_attempts: raw.incident?.max_attempts ?? raw.heal_max_attempts,
      stages,
    },
    approvals: raw.approvals.map((approval) => ({
      id: approval.id,
      tool: approval.tool,
      args: approval.args,
      reason: approval.reason,
      ts: approval.ts,
    })),
    approval_timeout_s: raw.approval_timeout_s,
    pause: raw.pause
      ? {
          deadline: raw.pause.deadline,
          reason: raw.pause.why,
        }
      : undefined,
    code_hash: raw.code_hash,
    policy_rules: Object.entries(raw.policy_rules).map(([id, rule]) => ({
      id,
      rule,
    })),
  }
}

function adaptLiveEvents(events: AgentEvent[]): StreamEvent[] {
  return events.map((event) => {
    const detail = asRecord(event.detail)
    const decision = String(detail.decision ?? '').toUpperCase()
    return {
      id: event.id,
      ts: event.ts,
      type: event.type,
      title: event.title,
      detail:
        typeof event.detail === 'string'
          ? event.detail
          : event.detail === null || event.detail === undefined
            ? undefined
            : JSON.stringify(event.detail),
      decision:
        decision === 'ALLOW' || decision === 'BLOCK' ? decision : undefined,
    }
  })
}

type Fault = { id: string; name: string; description: string; icon?: string }
const faults: Fault[] = [
  {
    id: 'poison_order',
    name: 'Poison order',
    description:
      'Place a malformed order in the ticket queue and watch how the worker handles it.',
    icon: 'box',
  },
  {
    id: 'provider_freeze',
    name: 'Provider freeze',
    description:
      'Make the ticket provider stop responding while its container stays online.',
    icon: 'activity',
  },
  {
    id: 'bad_deploy',
    name: 'Bad deploy',
    description:
      'Simulate a worker release that starts successfully but cannot fulfill tickets.',
    icon: 'terminal',
  },
  {
    id: 'db_readonly',
    name: 'Database read-only',
    description: 'Keep reads available while preventing order status updates.',
    icon: 'lock',
  },
]
const now = () => Math.floor(Date.now() / 1000)
const launched = now()
const time = (t: number) =>
  new Date(t * 1000).toLocaleTimeString('en-GB', { hour12: false })
const sampleSet = (bad: number): Sample[] =>
  Array.from({ length: 20 }, (_, i) => ({
    latency_s: i >= 20 - bad ? 5 + (i % 4) / 10 : 0.22 + ((i * 9) % 21) / 100,
    step: i >= 20 - bad ? 'fulfill_ticket' : 'checkout',
    ...(i >= 20 - bad ? { error: 'Ticket fulfillment timed out' } : {}),
  }))
export const demo: State = {
  mode: 'approval',
  llm: 'gemini-2.5-flash',
  llm_ok: true,
  step_through: false,
  journey: { status: 'failing', consecutive_failures: 6 },
  canary: sampleSet(6),
  containers: ['shop', 'worker', 'provider'].map((name) => ({
    name,
    state: 'running',
    restarts: 0,
  })),
  queue: { depth: 24, dead_letter: 3 },
  orders: { ticket_status: { Issued: 32, Pending: 13, Failed: 3 } },
  attempt: {
    n: 1,
    max_attempts: 3,
    stages: ['ok', 'ok', 'ok', 'blocked', 'skipped'],
  },
  approvals: [],
  approval_timeout_s: 75,
  incidents: [
    {
      id: 'INC-003',
      status: 'investigating',
      trigger: 'Ticket fulfillment timeout',
      first_failure: launched - 215,
      brief:
        'Checkout is accepting orders, but tickets aren’t being issued. All three containers are running.',
      hypothesis: 'A poison order is blocking the fulfillment queue.',
      confidence: 87,
      evidence: [
        'Six consecutive synthetic checkout failures.',
        'Three messages moved to the dead-letter queue.',
      ],
      steps: [
        'Inspect the first failed order.',
        'Replay the affected orders after quarantining the bad message.',
      ],
      proposed_replays: [
        { id: 'replay-003', title: 'Replay 3 affected orders' },
      ],
    },
    {
      id: 'INC-002',
      status: 'recovered',
      trigger: 'Provider response timeout',
      first_failure: launched - 4210,
      ended: launched - 4057,
      brief:
        'The ticket provider stopped responding. A subsequent canary confirmed ticket fulfillment had recovered.',
    },
    {
      id: 'INC-001',
      status: 'partial',
      trigger: 'Worker restart loop',
      first_failure: launched - 8200,
      ended: launched - 7890,
      brief:
        'The worker restarted and started issuing tickets again. Some older orders still need review.',
    },
  ],
}
export const seedEvents: StreamEvent[] = [
  {
    id: 1,
    ts: launched - 215,
    type: 'incident',
    title: 'Incident opened',
    detail: 'INC-003 · 6 consecutive canary failures.',
  },
  {
    id: 2,
    ts: launched - 212,
    type: 'step',
    title: 'Diagnose',
    detail: 'Checking the queue, containers and customer journey.',
  },
  {
    id: 3,
    ts: launched - 208,
    type: 'thought',
    title: 'All containers are running. The failure is in ticket fulfillment.',
  },
  {
    id: 4,
    ts: launched - 205,
    type: 'tool',
    title: 'inspect_queue()',
    detail: '{ "depth": 24, "dead_letter": 3 }',
  },
  {
    id: 5,
    ts: launched - 201,
    type: 'policy',
    title: 'Read-only inspection',
    decision: 'ALLOW',
    detail: 'Queue inspection is allowed in Approval mode.',
  },
  {
    id: 6,
    ts: launched - 194,
    type: 'verify',
    title: 'Journey still failing',
    detail: 'Independent canary: ticket not issued.',
  },
  {
    id: 7,
    ts: launched - 190,
    type: 'approval',
    title: 'Operator review requested',
    detail: 'Review the proposed replay in the incident report.',
  },
]
const statusStyles: Record<Status, [string, string]> = {
  ok: ['text-good bg-good/10 border-good/25', 'check'],
  recovered: ['text-good bg-good/10 border-good/25', 'check'],
  partial: ['text-warn bg-warn/10 border-warn/25', 'warning'],
  escalated: ['text-signal bg-signal/10 border-signal/25', 'warning'],
  failing: ['text-signal bg-signal/10 border-signal/25', 'x'],
  investigating: ['text-info bg-info/10 border-info/25', 'radar'],
}
export function Badge({ status }: { status: Status }) {
  const [style, icon] = statusStyles[status] || statusStyles.investigating
  return (
    <span
      className={`inline-flex w-fit items-center gap-1.5 rounded-full border px-2 py-1 font-mono text-[12px] leading-none ${style}`}
    >
      <Icon name={icon} size={12} />
      {status.toUpperCase()}
    </span>
  )
}
function SectionLabel({
  icon,
  children,
}: {
  icon: string
  children: ReactNode
}) {
  return (
    <div className={`${label} flex items-center gap-2 text-muted`}>
      <Icon name={icon} />
      {children}
    </div>
  )
}
function Brackets({ className = '' }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 ${className}`}
    >
      {[
        'top-0 left-0 border-t border-l',
        'top-0 right-0 border-t border-r',
        'bottom-0 left-0 border-b border-l',
        'bottom-0 right-0 border-b border-r',
      ].map((c) => (
        <i key={c} className={`absolute size-2.5 ${c}`} />
      ))}
    </span>
  )
}
export function Matrix({
  danger = true,
  id = 'journey',
}: {
  danger?: boolean
  id?: string
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 300 108"
      preserveAspectRatio="xMidYMid slice"
      className="absolute inset-0 h-full w-full"
    >
      <defs>
        <pattern
          id={`${id}-dots`}
          width="10"
          height="10"
          patternUnits="userSpaceOnUse"
        >
          <circle cx="1" cy="1" r=".75" fill="#676767" opacity=".38" />
        </pattern>
        <linearGradient id={`${id}-fade`}>
          <stop stopColor="white" stopOpacity=".15" />
          <stop offset=".45" stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity=".15" />
        </linearGradient>
        <mask id={`${id}-mask`}>
          <rect width="300" height="108" fill={`url(#${id}-fade)`} />
        </mask>
      </defs>
      <g mask={`url(#${id}-mask)`}>
        <rect width="300" height="108" fill={`url(#${id}-dots)`} />
        {Array.from({ length: 64 }, (_, i) => {
          const x = 8 + ((i * 37) % 287),
            y = 7 + ((i * 23) % 96)
          return (
            <path
              key={i}
              d={
                i % 5 === 0
                  ? `M${x} ${y}v-4m3 4v-7m3 7v-3`
                  : `M${x} ${y}h${(i % 3) + 3}${i % 4 === 0 ? 'm-4 3h4' : ''}`
              }
              stroke={
                danger && x > 154 && x < 210 && y > 33 && y < 78
                  ? '#f0384f'
                  : '#727272'
              }
              opacity={0.22 + (i % 5) * 0.12}
            />
          )
        })}
        <path
          d="M7 57h105l13-14 14 14h153"
          stroke="#818181"
          strokeDasharray="3 5"
          opacity=".6"
        />
        <path
          d="M154 40v-8h8m46 0h8v8m0 32v8h-8m-46 0h-8v-8"
          stroke={danger ? '#f0384f' : '#69d5a0'}
        />
      </g>
    </svg>
  )
}
function Health({ state }: { state: State }) {
  const bad = state.journey.status === 'failing'
  const samples = state.canary.slice(-20)
  const [focused, setFocused] = useState<number | null>(null)
  const active = focused === null ? undefined : samples[focused]
  return (
    <section aria-label="Journey health" className={`${panel} overflow-hidden`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
        <SectionLabel icon="activity">Journey health</SectionLabel>
        <span className={`${label} text-faint`}>Synthetic checkout</span>
      </div>
      <div className="grid gap-4 px-4 py-5 sm:grid-cols-[minmax(128px,1fr)_minmax(75px,.8fr)_minmax(174px,1.35fr)] sm:items-center sm:px-5">
        <div>
          <div className={`${label} mb-2 text-faint`}>Customer journey</div>
          <div
            className={`relative inline-flex items-center gap-2 px-2.5 py-1.5 font-mono text-xl font-medium tracking-tight ${bad ? 'bg-signal/10 text-signal' : 'bg-good/10 text-good'}`}
          >
            {bad && <Brackets />}
            <Icon name={bad ? 'x' : 'check'} size={19} />
            {bad ? 'FAILING' : 'OK'}
          </div>
          <p className="mt-2 text-sm text-muted">
            {state.journey.consecutive_failures} consecutive failures
          </p>
        </div>
        <div className="relative h-20 sm:h-24">
          <Matrix danger={bad} />
        </div>
        <div>
          <div className={`${label} mb-2 text-faint`}>Infrastructure</div>
          <div className="grid grid-cols-3 gap-1.5">
            {state.containers.map((c) => (
              <div
                key={c.name}
                className="min-w-0 rounded-md border border-line bg-base px-1.5 py-2 sm:px-2"
              >
                <div
                  className="truncate font-mono text-xs text-white"
                  title={c.name}
                >
                  {c.name}
                </div>
                <div className="mt-1 flex items-center gap-1 text-xs text-muted">
                  <i
                    className={`size-1.5 shrink-0 rounded-full ${c.state === 'running' ? 'bg-good' : 'bg-signal'}`}
                  />
                  <span className="truncate" title={c.state}>
                    {c.state}
                  </span>
                </div>
                <div className="mt-1 font-mono text-xs text-faint">
                  ↻ {c.restarts}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {bad && (
        <div className="border-t border-dashed border-line px-4 py-2.5 text-sm text-muted sm:px-5">
          <span className="mr-2 text-signal">↳</span>
          {state.containers.every((c) => c.state === 'running')
            ? 'Containers running, customers not getting tickets.'
            : 'Customers aren’t getting tickets. Check the infrastructure above.'}
        </div>
      )}
      <div className="relative flex flex-wrap items-center justify-between gap-x-4 border-t border-line px-4 sm:px-5">
        <span className={`${label} text-muted`}>
          Canary{' '}
          <span className="ml-1 text-faint">· Last {samples.length}</span>
        </span>
        <div
          className="grid grow grid-cols-10 sm:grow-0 sm:grid-cols-20"
          onMouseLeave={() => setFocused(null)}
        >
          {samples.map((s, i) => (
            <button
              key={i}
              onMouseEnter={() => setFocused(i)}
              onFocus={() => setFocused(i)}
              onBlur={() => setFocused(null)}
              onClick={() => setFocused(focused === i ? null : i)}
              title={`${s.step} · ${s.latency_s.toFixed(2)}s${s.error ? ` · ${s.error}` : ' · OK'}`}
              aria-label={`Probe ${i + 1}: ${s.step}, ${s.latency_s.toFixed(2)} seconds, ${s.error || 'OK'}`}
              className="grid h-11 min-w-3.5 place-items-center rounded hover:bg-raised lg:min-w-4"
            >
              <span
                className={`size-[7px] rounded-full ${s.error ? 'bg-signal' : 'bg-good'}`}
              />
            </button>
          ))}
        </div>
        {active && (
          <div
            role="tooltip"
            className="pointer-events-none absolute right-3 bottom-11 z-10 max-w-[calc(100%-24px)] rounded-md border border-strong bg-raised px-3 py-2 font-mono text-xs"
          >
            {active.step} · {active.latency_s.toFixed(2)}s ·{' '}
            {active.error || 'OK'}
          </div>
        )}
      </div>
    </section>
  )
}
function Metrics({ state }: { state: State }) {
  const entries = Object.entries(state.orders.ticket_status || {})
  const total = entries.reduce((sum, [, count]) => sum + count, 0)
  const colors = ['#69d5a0', '#a3a3a3', '#ff5368', '#86b8ff', '#e8b464']
  const warn = !state.queue.error && (state.queue.dead_letter || 0) > 0
  return (
    <div className="grid gap-3 min-[570px]:grid-cols-3">
      <div className={`${panel} min-w-0 p-4`}>
        <SectionLabel icon="queue">Queue depth</SectionLabel>
        <div className="mt-2 text-3xl tracking-tight tabular-nums">
          {state.queue.error ? '—' : (state.queue.depth ?? '—')}
        </div>
        <p className="mt-1 text-sm text-muted">
          {state.queue.error || state.queue.depth == null
            ? 'Unavailable'
            : 'Messages in queue'}
        </p>
      </div>
      <div
        className={`${panel} relative min-w-0 p-4 ${warn ? 'border-warn/35 bg-[#19150f]' : ''}`}
      >
        {warn && <Brackets className="text-warn" />}
        <SectionLabel icon="warning">Dead-letter</SectionLabel>
        <div
          className={`mt-2 text-3xl tracking-tight tabular-nums ${warn ? 'text-warn' : ''}`}
        >
          {state.queue.error ? '—' : (state.queue.dead_letter ?? '—')}
        </div>
        <p className="mt-1 text-sm text-muted">
          {state.queue.error || state.queue.dead_letter == null
            ? 'Unavailable'
            : 'Failed messages'}
        </p>
      </div>
      <div className={`${panel} min-w-0 p-4`}>
        <SectionLabel icon="bars">Orders</SectionLabel>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="text-3xl tracking-tight tabular-nums">
            {state.orders.error || !state.orders.ticket_status ? '—' : total}
          </span>
          <span className="text-sm text-muted">
            {state.orders.error || !state.orders.ticket_status
              ? 'Unavailable'
              : 'total'}
          </span>
        </div>
        {!state.orders.error && !!entries.length && (
          <>
            <div
              aria-hidden="true"
              className="mt-2 flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-raised"
            >
              {entries.map(
                ([name, count], i) =>
                  count > 0 && (
                    <span
                      key={name}
                      style={{
                        flexGrow: count,
                        background: colors[i % colors.length],
                      }}
                    />
                  ),
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-2 gap-y-1">
              {entries.map(([name, count], i) => (
                <span
                  key={name}
                  className="flex items-center gap-1 font-mono text-xs text-muted"
                >
                  <i
                    className="size-1.5 rounded-sm"
                    style={{ background: colors[i % colors.length] }}
                  />
                  {name} {count}
                </span>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
const stageStyle: Record<Stage, [string, string]> = {
  ok: ['check', 'text-good'],
  failed: ['x', 'text-signal'],
  blocked: ['lock', 'text-warn'],
  running: ['radar', 'text-info'],
  skipped: ['dash', 'text-faint'],
}
export function Stepper({ attempt }: { attempt: State['attempt'] }) {
  return (
    <section className={`${panel} p-4 sm:px-5`} aria-label="Attempt stepper">
      <div className="flex flex-wrap justify-between gap-2">
        <SectionLabel icon="radar">Attempt stepper</SectionLabel>
        <span
          className={`${label} rounded border border-line px-2 py-0.5 text-muted`}
        >
          Attempt {attempt.n} / {attempt.max_attempts}
        </span>
      </div>
      <ol className="mt-3 grid grid-cols-3 gap-2 min-[570px]:grid-cols-5">
        {steps.map((step, i) => {
          const stage = attempt.stages[i] || 'skipped'
          const [icon, color] = stageStyle[stage] || stageStyle.skipped
          return (
            <li
              key={step}
              className={`relative flex min-w-0 flex-col items-start gap-2 rounded-md border px-2 py-2 text-sm capitalize min-[680px]:flex-row min-[680px]:items-center ${stage === 'blocked' || stage === 'failed' ? 'border-signal/35 bg-signal/5' : 'border-line bg-base'}`}
              title={`${step}: ${stage}`}
            >
              <Icon name={icon} size={14} />
              <span className={color}>{step}</span>
              <span className="sr-only">: {stage}</span>
              {(stage === 'failed' || stage === 'blocked') && (
                <Brackets className="text-signal" />
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

const eventIcons: Record<string, string> = {
  incident: 'warning',
  step: 'radar',
  thought: 'activity',
  tool: 'terminal',
  policy: 'shield',
  verify: 'check',
  approval: 'lock',
  report: 'report',
}
export function Timeline({
  events,
  live,
  offline,
}: {
  events: StreamEvent[]
  live: boolean
  offline: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (!paused && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [events, paused])
  return (
    <aside
      className={`${panel} min-w-0 self-start overflow-hidden`}
      aria-label="Live agent timeline"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-4">
        <SectionLabel icon="activity">Agent timeline</SectionLabel>
        <span
          className={`${label} flex items-center gap-1.5 ${live ? 'text-good' : offline ? 'text-signal' : 'text-muted'}`}
        >
          <i
            className={`size-1.5 rounded-full ${live ? 'bg-good' : offline ? 'bg-signal' : 'bg-faint'}`}
          />
          {live ? 'Live' : offline ? 'Offline' : 'Demo'}
        </span>
      </div>
      <div
        className="max-h-[570px] overflow-y-auto px-4 py-1"
        ref={box}
        onScroll={() => {
          const el = box.current
          if (el)
            setPaused(el.scrollHeight - el.scrollTop - el.clientHeight > 28)
        }}
      >
        {!events.length && (
          <p className="p-3 text-sm text-muted">No events yet.</p>
        )}
        {events.map((e) => (
          <div
            key={e.id}
            className="relative grid grid-cols-[24px_minmax(0,1fr)] gap-2.5 py-3 [&:not(:last-child)]:before:absolute [&:not(:last-child)]:before:top-9 [&:not(:last-child)]:before:bottom-[-12px] [&:not(:last-child)]:before:left-[11px] [&:not(:last-child)]:before:border-l [&:not(:last-child)]:before:border-line"
          >
            <span
              className={`relative z-[1] grid size-6 place-items-center rounded-md border border-line bg-raised ${e.type === 'incident' ? 'text-signal' : e.type === 'approval' ? 'text-warn' : 'text-muted'}`}
            >
              <Icon name={eventIcons[e.type] || 'activity'} size={13} />
            </span>
            <details
              className={`group min-w-0 ${e.type === 'approval' ? 'border-l border-warn/50 pl-2' : ''}`}
            >
              <summary className="relative min-h-11 list-none pr-4 [&::-webkit-details-marker]:hidden">
                <div className="flex flex-wrap items-center justify-between gap-x-1 font-mono text-xs uppercase text-faint">
                  <span>{e.type}</span>
                  <time>{time(e.ts)}</time>
                </div>
                <div
                  className={`mt-1.5 break-words text-sm leading-relaxed ${e.type === 'thought' ? 'italic text-muted' : e.type === 'tool' ? 'rounded border border-line bg-base px-2 py-1 font-mono text-muted' : e.type === 'verify' ? 'rounded border border-strong bg-raised px-2 py-1' : ''}`}
                >
                  {e.title}
                </div>
                {e.decision && (
                  <span
                    className={`font-mono text-xs ${e.decision === 'ALLOW' ? 'text-good' : 'text-signal'}`}
                  >
                    {e.decision}
                  </span>
                )}
                <span className="absolute top-6 right-0 text-faint group-open:rotate-90">
                  <Icon name="chevron" size={12} />
                </span>
              </summary>
              {e.detail && (
                <p
                  className={`mt-2 whitespace-pre-wrap break-words text-sm text-muted ${e.type === 'tool' ? 'font-mono' : ''}`}
                >
                  {e.detail}
                </p>
              )}
            </details>
          </div>
        ))}
      </div>
      {paused && (
        <div className="border-t border-line p-2">
          <button
            className={`${button} w-full`}
            onClick={() => setPaused(false)}
          >
            <Icon name="down" /> Jump to latest
          </button>
        </div>
      )}
      {!paused && (
        <div className="border-t border-line px-4 py-3 font-mono text-xs text-faint">
          {events.length} {events.length === 1 ? 'event' : 'events'} recorded
        </div>
      )}
    </aside>
  )
}
function History({
  incidents,
  selected,
  onSelect,
}: {
  incidents: Incident[]
  selected?: string
  onSelect: (id: string) => void
}) {
  return (
    <aside
      className={`${panel} self-start overflow-hidden`}
      aria-label="Incident history"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-4">
        <SectionLabel icon="history">Incident history</SectionLabel>
        <span className="rounded border border-line px-1.5 py-0.5 font-mono text-xs text-muted">
          {String(incidents.length).padStart(2, '0')}
        </span>
      </div>
      {!incidents.length && (
        <p className="p-4 text-sm text-muted">No incidents recorded.</p>
      )}
      {incidents.map((i) => (
        <button
          key={i.id}
          type="button"
          aria-pressed={selected === i.id}
          onClick={() => onSelect(i.id)}
          className={`relative block w-full border-b border-l-2 border-b-line px-3 py-3.5 text-left last:border-b-0 hover:bg-raised ${selected === i.id ? 'border-l-signal bg-raised' : 'border-l-transparent'}`}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="font-mono text-sm font-medium">{i.id}</span>
            <Icon name="chevron" size={14} />
          </div>
          <p className="mt-1 break-words text-sm leading-snug text-muted">
            {i.trigger}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
            <Badge status={i.status} />
            <time
              className="font-mono text-xs text-faint"
              dateTime={new Date(i.first_failure * 1000).toISOString()}
            >
              {time(i.first_failure).slice(0, 5)}
            </time>
          </div>
        </button>
      ))}
    </aside>
  )
}
function Brief({ text }: { text: string }) {
  const inline = (value: string) =>
    value
      .split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g)
      .map((part, i) => {
        const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/)
        return link ? (
          <a className="underline" href={link[2]} key={i}>
            {link[1]}
          </a>
        ) : part.startsWith('**') && part.endsWith('**') ? (
          <strong className="text-white" key={i}>
            {part.slice(2, -2)}
          </strong>
        ) : part.startsWith('`') && part.endsWith('`') ? (
          <code key={i} className="text-white">
            {part.slice(1, -1)}
          </code>
        ) : (
          part
        )
      })
  return (
    <div className="space-y-2 text-sm leading-relaxed text-muted">
      {text
        .trim()
        .split(/\n\s*\n/)
        .map((block, i) =>
          block.split('\n').every((line) => /^[-*] /.test(line)) ? (
            <ul key={i} className="list-disc pl-5">
              {block.split('\n').map((line, j) => (
                <li key={j}>{inline(line.slice(2))}</li>
              ))}
            </ul>
          ) : /^#{1,6} /.test(block) ? (
            <h4 key={i} className="font-semibold text-white">
              {inline(block.replace(/^#{1,6} /, ''))}
            </h4>
          ) : (
            <p className="whitespace-pre-line" key={i}>
              {inline(block)}
            </p>
          ),
        )}
    </div>
  )
}
function Report({
  incident: i,
  onReplay,
  busy,
}: {
  incident?: Incident
  onReplay: (id: string, accept: boolean) => void
  busy: boolean
}) {
  const duration = i?.ended ? Math.max(0, i.ended - i.first_failure) : undefined
  return (
    <section
      className={`${panel} overflow-hidden`}
      aria-label="Incident report"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
        <SectionLabel icon="report">Incident report</SectionLabel>
        {i && <Badge status={i.status} />}
      </div>
      {!i ? (
        <p className="p-5 text-sm text-muted">
          Incident findings will appear here.
        </p>
      ) : (
        <div className="p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <h2 className="text-lg font-medium tracking-tight">{i.trigger}</h2>
            <div className="text-sm text-muted">
              Time to resolution:{' '}
              <span className="text-white">
                {duration === undefined
                  ? '—'
                  : `${Math.floor(duration / 60)}m ${duration % 60}s`}
              </span>
            </div>
          </div>
          <div className="mt-2">
            <Brief text={i.brief} />
          </div>
          {i.hypothesis && (
            <div className="mt-4 rounded-lg border border-line border-l-signal bg-base p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="grid size-7 place-items-center rounded-md border border-line bg-raised text-signal">
                  <Icon name="mark" size={17} />
                </span>
                <span className="text-sm font-medium">Agent finding</span>
                <span
                  className={`${label} rounded border border-strong px-1 text-muted`}
                >
                  App
                </span>
                <time className="ml-auto font-mono text-xs text-faint">
                  {time(i.first_failure)}
                </time>
              </div>
              <p className="mt-2 text-sm font-medium">{i.hypothesis}</p>
              {i.confidence !== undefined && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-muted">
                    Confidence {i.confidence}%
                  </span>
                  <progress
                    className="h-1.5 w-20 accent-info"
                    max={100}
                    value={i.confidence}
                    aria-label="Hypothesis confidence"
                  />
                </div>
              )}
              {(!!i.evidence?.length || !!i.steps?.length) && (
                <details className="mt-1">
                  <summary className="flex min-h-11 w-fit items-center gap-1.5 text-sm text-muted">
                    <Icon name="chevron" size={13} /> Evidence and operator
                    steps
                  </summary>
                  <ul className="list-disc pl-6 text-sm text-muted">
                    {i.evidence?.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                  <ol className="mt-2 list-decimal pl-6 text-sm text-muted">
                    {i.steps?.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ol>
                </details>
              )}
              {i.proposed_replays?.map((r) => (
                <div
                  className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2"
                  key={r.id}
                >
                  <span className="mr-auto text-sm text-muted">{r.title}</span>
                  <button
                    className={button}
                    disabled={busy}
                    onClick={() => onReplay(r.id, true)}
                  >
                    Approve
                  </button>
                  <button
                    className={`${button} !bg-transparent`}
                    disabled={busy}
                    onClick={() => onReplay(r.id, false)}
                  >
                    Dismiss
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

async function request<T>(
  base: string,
  path: string,
  body?: object,
): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers:
      body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  })
  if (!res.ok) throw new Error(String(res.status))
  return res.status === 204
    ? (undefined as T)
    : ((await res.json().catch(() => undefined)) as T)
}

async function loadLiveSnapshot(base: string): Promise<{
  state: State
  details: LiveIncidentDetail[]
}> {
  const [raw, incidents] = await Promise.all([
    request<AgentState>(base, '/state'),
    request<IncidentSummary[]>(base, '/incidents'),
  ])
  const details = await Promise.all(
    incidents.map(async (incident) => ({
      incident,
      detail: await request<IncidentDetail>(
        base,
        `/incidents/${encodeURIComponent(incident.id)}`,
      ),
    })),
  )
  return {
    state: adaptLiveState(raw, incidents, details),
    details,
  }
}

function faultCatalog(value: unknown): Fault[] {
  const source =
    typeof value === 'object' &&
    value !== null &&
    'faults' in value &&
    Array.isArray(value.faults)
      ? value.faults
      : value
  if (Array.isArray(source)) {
    return source
      .filter(
        (item): item is Record<string, unknown> =>
          typeof item === 'object' && item !== null,
      )
      .map((item) => ({
        id: String(item.id ?? item.name ?? ''),
        name: String(item.name ?? item.id ?? ''),
        description: String(item.description ?? ''),
        icon: typeof item.icon === 'string' ? item.icon : undefined,
      }))
  }
  if (typeof source === 'object' && source !== null) {
    return Object.entries(source).map(([id, description]) => ({
      id,
      name: id,
      description: String(description),
    }))
  }
  return []
}
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string
  children: ReactNode
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current
    el?.showModal()
    return () => {
      el?.close()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-labelledby="modal-title"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      className="fixed inset-0 m-auto w-[min(92vw,480px)] rounded-[14px] border border-strong bg-surface p-5 text-white backdrop:bg-black/75 sm:p-6"
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 id="modal-title" className="text-xl font-medium">
          {title}
        </h2>
        <button
          aria-label="Close dialog"
          className={`${button} !bg-transparent`}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      {children}
    </dialog>
  )
}

export type CoreSnapshot = {
  state: State
  events: StreamEvent[]
  connected: boolean
  live: boolean
}
export default function App({
  page,
  active,
  onSnapshot,
  audit,
}: {
  page: 'control' | 'chaos'
  active: boolean
  onSnapshot: (data: CoreSnapshot) => void
  audit: (entry: string) => void
}) {
  const [state, setState] = useState(demo)
  const [events, setEvents] = useState(seedEvents)
  const [selected, setSelected] = useState<string>()
  const [catalog, setCatalog] = useState(faults)
  const [seed, setSeed] = useState('')
  const [connection, setConnection] = useState<{
    agent: string
    chaos: string
  }>()
  const [agentUrl, setAgentUrl] = useState('/api/agent')
  const [chaosUrl, setChaosUrl] = useState('/api/chaos')
  const [connected, setConnected] = useState(false)
  const [modal, setModal] = useState<'reset' | 'connect' | 'fault-reset'>()
  const [typed, setTyped] = useState('')
  const [pendingFault, setPendingFault] = useState<{ fault?: Fault }>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>()
  const [hiddenPrompt, setHiddenPrompt] = useState<string>()
  const [expired, setExpired] = useState<string>()
  const [clock, setClock] = useState(now)
  const cursor = useRef(0)
  const epoch = useRef(0)
  const incident =
    state.incidents.find((i) => i.id === selected) || state.incidents[0]
  const approval = state.approvals[0]
  const pause = state.pause
  const promptKey = approval
    ? `approval-${approval.id}`
    : pause
      ? `pause-${pause.deadline}`
      : undefined
  const prompt = Boolean(
    active &&
    promptKey &&
    promptKey !== hiddenPrompt &&
    !modal &&
    page === 'control',
  )
  const deadline = approval
    ? approval.ts + state.approval_timeout_s
    : (pause?.deadline ?? 0)
  const remaining = Math.max(0, Math.ceil(deadline - clock))

  useEffect(() => {
    onSnapshot({ state, events, connected, live: !!connection })
  }, [state, events, connected, connection, onSnapshot])
  useEffect(() => {
    const command = (e: Event) => {
      const action = (e as CustomEvent<string>).detail
      if (action.startsWith('INC-')) setSelected(action)
      else {
        setTyped('')
        setModal(action === 'reset' ? 'reset' : 'connect')
      }
    }
    window.addEventListener('faultline-core', command)
    return () => window.removeEventListener('faultline-core', command)
  }, [])
  useEffect(() => {
    if (!active || connection) return
    let cancelled = false
    void (async () => {
      try {
        const [live, available] = await Promise.all([
          loadLiveSnapshot('/api/agent'),
          request<unknown>('/api/chaos', '/faults'),
        ])
        if (cancelled) return
        const catalog = faultCatalog(available)
        cursor.current = 0
        setEvents([])
        setSelected(live.state.incidents[0]?.id)
        setState(live.state)
        if (catalog.length) setCatalog(catalog)
        setConnection({ agent: '/api/agent', chaos: '/api/chaos' })
        setConnected(true)
      } catch {
        if (!cancelled) setConnected(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [active, connection, page])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(undefined), 5200)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (!promptKey) return
    const timer = setInterval(() => setClock(now()), 1000)
    return () => clearInterval(timer)
  }, [promptKey])
  useEffect(() => {
    if (!connection) return
    let active = true,
      pollingState = false,
      pollingEvents = false
    const pollState = async () => {
      if (pollingState) return
      pollingState = true
      const revision = epoch.current
      try {
        const live = await loadLiveSnapshot(connection.agent)
        if (active && revision === epoch.current) {
          setState(live.state)
          setConnected(true)
        }
      } catch {
        if (active) setConnected(false)
      } finally {
        pollingState = false
      }
    }
    const pollEvents = async () => {
      if (pollingEvents) return
      pollingEvents = true
      const revision = epoch.current
      try {
        const result = await request<AgentEvent[] | { events: AgentEvent[] }>(
          connection.agent,
          `/events?after=${cursor.current}`,
        )
        if (!active || revision !== epoch.current) return
        const next = adaptLiveEvents(
          (Array.isArray(result) ? result : result.events)
            .filter((e) => e.id > cursor.current)
            .sort((a, b) => a.id - b.id),
        )
        if (next.length) {
          cursor.current = next[next.length - 1].id
          setEvents((prev) => [...prev, ...next])
        }
      } catch {
        /* Retain the last successful stream. */
      } finally {
        pollingEvents = false
      }
    }
    void pollState()
    void pollEvents()
    const a = setInterval(pollState, 2000),
      b = setInterval(pollEvents, 1500)
    return () => {
      active = false
      clearInterval(a)
      clearInterval(b)
    }
  }, [connection])

  function addEvent(type: string, title: string, detail?: string) {
    setEvents((prev) => [
      ...prev,
      { id: (prev.at(-1)?.id || 0) + 1, ts: now(), type, title, detail },
    ])
  }
  async function post(
    service: 'agent' | 'chaos',
    path: string,
    body: object,
    local: () => void,
    message?: string,
    on404?: () => void,
  ) {
    setBusy(true)
    try {
      if (connection) {
        await request(connection[service], path, body)
        epoch.current++
        if (service === 'agent' && path === '/reset') {
          cursor.current = 0
          setEvents([])
          setSelected(undefined)
        }
        try {
          const live = await loadLiveSnapshot(connection.agent)
          setState(live.state)
          setConnected(true)
        } catch {
          setConnected(false)
          setNotice({
            text: 'Action completed, but agent state could not be refreshed.',
            error: true,
          })
          return true
        }
      } else local()
      if (message) setNotice({ text: message })
      if (service === 'agent') audit(message || `Agent action: ${path}`)
      return true
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === '404' && on404) on404()
      else
        setNotice({
          text:
            code === '404'
              ? service === 'chaos'
                ? 'Unknown fault (404).'
                : 'This action is not available (404).'
              : code === '500'
                ? 'The service could not complete the request (500).'
                : 'Request failed. Check the service and try again.',
          error: true,
        })
      return false
    } finally {
      setBusy(false)
    }
  }
  function healthy(clearHistory: boolean) {
    setState((s) => ({
      ...s,
      journey: { status: 'ok', consecutive_failures: 0 },
      canary: sampleSet(0),
      queue: { depth: 0, dead_letter: 0 },
      orders: {
        ticket_status: { Issued: clearHistory ? 0 : 48, Pending: 0, Failed: 0 },
      },
      incidents: clearHistory
        ? []
        : s.incidents.map((i) =>
            i.status === 'investigating'
              ? {
                  ...i,
                  status: 'recovered',
                  ended: now(),
                  proposed_replays: [],
                }
              : i,
          ),
      attempt: {
        ...s.attempt,
        stages: clearHistory
          ? steps.map(() => 'skipped')
          : steps.map(() => 'ok'),
      },
      approvals: [],
      pause: undefined,
    }))
    if (clearHistory) {
      setEvents([])
      setSelected(undefined)
    } else
      addEvent(
        'verify',
        'Customer journey recovered',
        'The independent canary confirmed ticket issuance.',
      )
  }
  function simulate(fault: Fault) {
    const ts = now()
    const id = `INC-${String(Math.max(0, ...state.incidents.map((i) => Number(i.id.split('-').at(-1)) || 0)) + 1).padStart(3, '0')}`
    setState((s) => ({
      ...s,
      journey: { status: 'failing', consecutive_failures: 6 },
      canary: sampleSet(6),
      queue: { depth: 24, dead_letter: 3 },
      orders: demo.orders,
      attempt: {
        n: 1,
        max_attempts: 3,
        stages: [
          'ok',
          'ok',
          'ok',
          s.mode.toLowerCase() === 'shadow' ? 'skipped' : 'blocked',
          'skipped',
        ],
      },
      incidents: [
        {
          ...demo.incidents[0],
          id,
          trigger: 'Ticket fulfillment timeout',
          first_failure: ts,
          hypothesis:
            'The failure is in ticket fulfillment. The underlying cause is not confirmed.',
          confidence: undefined,
          steps: [
            'Compare the failing canary with the queue and container state.',
          ],
          proposed_replays:
            s.mode.toLowerCase() === 'approval'
              ? [{ id: `replay-${id}`, title: 'Replay 3 affected orders' }]
              : [],
          brief:
            'The synthetic checkout did not receive a ticket. Review the canary and queue before retrying affected orders.',
        },
        ...s.incidents,
      ],
      approvals:
        s.mode.toLowerCase() === 'approval'
          ? [
              {
                id,
                tool: 'replay_orders',
                args: { count: 3 },
                reason:
                  'Retry the three affected orders after reviewing the queue.',
                ts,
              },
            ]
          : [],
      pause: s.step_through
        ? {
            reason: 'Diagnosis complete. Continue to the next step.',
            deadline: ts + 90,
          }
        : undefined,
    }))
    setSelected(id)
    addEvent(
      'incident',
      'Incident opened',
      `${id} · Synthetic checkout failed.`,
    )
    if (state.mode.toLowerCase() === 'autonomous' && !state.step_through) {
      if (fault.id === 'poison_order') healthy(false)
      else
        addEvent(
          'verify',
          'Journey still failing',
          'Automatic replay did not restore ticket issuance.',
        )
    }
  }
  function inject(fault?: Fault) {
    const random = seed.trim()
      ? Array.from(seed).reduce(
          (n, char) => (n * 31 + char.charCodeAt(0)) >>> 0,
          0,
        ) % faults.length
      : crypto.getRandomValues(new Uint32Array(1))[0] % faults.length
    if (connection) {
      const path = fault
        ? `/inject/${encodeURIComponent(fault.id)}`
        : `/inject/random${seed.trim() ? `?seed=${encodeURIComponent(seed.trim())}` : ''}`
      void post(
        'chaos',
        path,
        {},
        () => undefined,
        fault ? `${fault.name} injected.` : 'A fault was injected.',
      )
      setPendingFault(undefined)
      return
    }
    simulate(fault || faults[random])
    const message = fault ? `${fault.name} injected.` : 'A fault was injected'
    setNotice({ text: message })
    audit(message)
    setPendingFault(undefined)
  }
  async function connect(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    const urls = {
      agent: agentUrl.trim().replace(/\/+$/, ''),
      chaos: chaosUrl.trim().replace(/\/+$/, ''),
    }
    try {
      for (const url of Object.values(urls)) {
        const parsed = new URL(url, window.location.origin)
        if (
          !['http:', 'https:'].includes(parsed.protocol) ||
          parsed.username ||
          parsed.password ||
          parsed.search ||
          parsed.hash
        ) {
          throw new Error()
        }
      }
      const [live, available] = await Promise.all([
        loadLiveSnapshot(urls.agent),
        request<unknown>(urls.chaos, '/faults'),
      ])
      const catalog = faultCatalog(available)
      if (!live.state.journey || !live.state.incidents || !catalog.length) {
        throw new Error()
      }
      cursor.current = 0
      setEvents([])
      setSelected(undefined)
      setState(live.state)
      setCatalog(catalog)
      setConnection(urls)
      setConnected(true)
      setModal(undefined)
      setNotice({ text: 'Connected to both local services.' })
    } catch {
      setNotice({
        text: 'Could not connect to both APIs. Check the URLs and browser CORS settings.',
        error: true,
      })
    } finally {
      setBusy(false)
    }
  }
  function answer(accept: boolean) {
    if (!promptKey) return
    if (approval)
      void post(
        'agent',
        `/approvals/${encodeURIComponent(approval.id)}`,
        { decision: accept ? 'approve' : 'deny' },
        () => {
          setState((s) => ({
            ...s,
            approvals: s.approvals.filter((a) => a.id !== approval.id),
          }))
          if (accept) healthy(false)
          else {
            setState((s) => ({
              ...s,
              incidents: s.incidents.map((i) =>
                i.id === approval.id ? { ...i, proposed_replays: [] } : i,
              ),
            }))
            addEvent('policy', 'Operator denied replay')
          }
        },
        accept ? 'Action approved.' : 'Action denied.',
        () => setExpired(promptKey),
      )
    else
      void post(
        'agent',
        '/stepmode/continue',
        {},
        () => {
          setState((s) => ({ ...s, pause: undefined }))
          addEvent('step', 'Operator continued the attempt')
        },
        'Attempt continued.',
        () => setExpired(promptKey),
      )
  }
  function replay(id: string, accept: boolean) {
    void post(
      'agent',
      `/incidents/${encodeURIComponent(incident?.id ?? '')}/replays/${encodeURIComponent(id)}`,
      { decision: accept ? 'approve' : 'deny' },
      () => {
        if (
          accept &&
          incident?.id === state.incidents[0]?.id &&
          incident?.status === 'investigating'
        )
          healthy(false)
        else
          setState((s) => ({
            ...s,
            incidents: s.incidents.map((i) => ({
              ...i,
              proposed_replays: i.proposed_replays?.filter((r) => r.id !== id),
            })),
          }))
      },
      accept ? 'Replay approved.' : 'Replay dismissed.',
    )
  }
  return (
    <div
      hidden={!active}
      className="@container mx-auto min-h-screen max-w-[1536px] px-3 sm:px-5"
    >
      {page === 'control' && !state.llm_ok && (
        <div
          role="alert"
          className="bg-gradient-to-b from-[#b61d39] to-[#9a1530] px-4 py-2 text-sm text-white"
        >
          {state.llm_error || 'LLM unavailable'} · Incidents will escalate.
        </div>
      )}
      <header
        className={`relative isolate overflow-hidden border-x border-b px-4 py-6 sm:px-6 lg:py-7 ${page === 'chaos' ? 'border-signal/35' : 'border-line'}`}
      >
        <div className="pointer-events-none absolute inset-y-0 right-0 -z-10 hidden w-[45%] opacity-45 sm:block">
          <Matrix
            id="header"
            danger={page === 'chaos' || state.journey.status === 'failing'}
          />
        </div>
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <div
              className={`${label} flex items-center gap-2 ${page === 'chaos' ? 'text-signal' : 'text-muted'}`}
            >
              <Icon name={page === 'chaos' ? 'bolt' : 'activity'} size={14} />
              {page === 'chaos'
                ? 'Chaos Console · Attacker side'
                : 'Self-healing operations'}
            </div>
            <h1 className="mt-2 text-[clamp(2.25rem,4vw,2.75rem)] leading-[1.1] tracking-[-.045em]">
              {page === 'chaos' ? 'Chaos Console' : 'Control Room'}
            </h1>
            <p className="mt-2 text-sm text-muted sm:text-base">
              {page === 'chaos'
                ? 'Inject controlled faults to test how ticket fulfillment recovers.'
                : 'Monitor ticket fulfillment and review the agent’s response.'}
            </p>
          </div>
          {page === 'control' && (
            <button
              className={`${button} !bg-base max-md:hidden`}
              onClick={() => {
                setTyped('')
                setModal('reset')
              }}
              disabled={busy}
            >
              <Icon name="reset" size={15} />
              Reset
            </button>
          )}
          {page === 'chaos' && (
            <button
              className={`${button} !bg-base`}
              disabled={busy}
              onClick={() => {
                setTyped('')
                setModal('fault-reset')
              }}
            >
              <Icon name="reset" />
              Reset all faults
            </button>
          )}
        </div>
      </header>
      {page === 'control' ? (
        <>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-x border-b border-line px-3 py-2.5 sm:px-5">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`${label} text-muted`}>Agent mode</span>
              <div
                role="group"
                aria-label="Agent mode"
                className="flex flex-wrap gap-0.5 rounded-lg border border-line bg-base p-0.5"
              >
                {modes.map((mode, i) => (
                  <button
                    key={mode}
                    disabled={busy}
                    aria-pressed={
                      state.mode.toLowerCase() === mode.toLowerCase()
                    }
                    title={modeHelp[i]}
                    onClick={() =>
                      void post(
                        'agent',
                        '/mode',
                        { mode: mode.toLowerCase() },
                        () => {
                          setState((s) => ({
                            ...s,
                            mode: mode.toLowerCase(),
                            ...(mode === 'Shadow' ? { approvals: [] } : {}),
                          }))
                          addEvent('system', `Mode changed to ${mode}`)
                        },
                      )
                    }
                    className={`min-h-11 rounded-md border px-2 text-sm sm:px-3 ${state.mode.toLowerCase() === mode.toLowerCase() ? 'border-strong bg-raised text-white' : 'border-transparent text-muted hover:bg-raised'}`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 sm:ml-auto">
              <span
                className="flex items-center gap-2 rounded-md border border-line bg-base px-2 py-1.5 font-mono text-xs text-muted"
                title={state.llm_ok ? 'LLM available' : 'LLM unavailable'}
              >
                <i
                  className={`size-1.5 rounded-full ${state.llm_ok ? 'bg-good' : 'bg-signal'}`}
                />
                {state.llm}
                <span className="sr-only">
                  {state.llm_ok ? ' available' : ' unavailable'}
                </span>
              </span>
              <button
                role="switch"
                aria-checked={state.step_through}
                disabled={busy}
                className="flex min-h-11 items-center gap-2 rounded-md px-1 text-sm text-muted hover:text-white"
                onClick={() =>
                  void post(
                    'agent',
                    '/stepmode',
                    { on: !state.step_through },
                    () =>
                      setState((s) => ({
                        ...s,
                        step_through: !s.step_through,
                        pause: undefined,
                      })),
                  )
                }
              >
                <span
                  className={`relative h-[18px] w-8 rounded-full border ${state.step_through ? 'border-good/55 bg-good/20' : 'border-strong bg-raised'}`}
                >
                  <i
                    className={`absolute top-[3px] size-2.5 rounded-full ${state.step_through ? 'right-[3px] bg-good' : 'left-[3px] bg-faint'}`}
                  />
                </span>
                Step-through
              </button>
              {promptKey && !prompt && (
                <button
                  className={button}
                  onClick={() => setHiddenPrompt(undefined)}
                >
                  {approval ? 'Review approval' : 'Review pause'}
                </button>
              )}
            </div>
          </div>
          <main className="grid gap-3.5 border-x border-line p-3 sm:p-4 @[760px]:grid-cols-[minmax(175px,.33fr)_minmax(0,1fr)] @[1130px]:grid-cols-[minmax(185px,.33fr)_minmax(0,1fr)_minmax(240px,.45fr)] xl:gap-4">
            <History
              incidents={state.incidents}
              selected={incident?.id}
              onSelect={setSelected}
            />
            <div className="grid min-w-0 content-start gap-3.5">
              <Health state={state} />
              <Metrics state={state} />
              <Stepper attempt={state.attempt} />
              <Report incident={incident} onReplay={replay} busy={busy} />
            </div>
            <div className="min-w-0 @[760px]:col-start-2 @[1130px]:col-start-3 @[1130px]:row-start-1">
              <Timeline
                events={events}
                live={!!connection && connected}
                offline={!!connection && !connected}
              />
            </div>
          </main>
        </>
      ) : (
        <main
          className="border-x border-line p-4 sm:p-6"
          onClick={(e) => {
            const target = (e.target as HTMLElement).closest(
              'button[data-fault]',
            )
            if (target)
              setPendingFault({
                fault: catalog.find(
                  (f) => f.id === target.getAttribute('data-fault'),
                ),
              })
          }}
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <SectionLabel icon="grid">Available faults</SectionLabel>
            <span className="font-mono text-xs text-muted">
              {connection ? 'CONNECTED SANDBOX' : 'LOCAL SIMULATION'} ·{' '}
              {catalog.length} FAULTS
            </span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {catalog.map((f) => (
              <article
                key={f.id}
                className={`${panel} flex flex-col border-signal/25 p-4 sm:p-5`}
              >
                <span className="mb-4 grid size-10 place-items-center rounded-md border border-signal/30 bg-signal/10 text-signal">
                  <Icon name={f.icon || 'bolt'} size={20} />
                </span>
                <p className={`${label} break-all text-signal`}>{f.id}</p>
                <h2 className="mt-1 text-xl font-medium">{f.name}</h2>
                <p className="mt-2 mb-5 text-sm leading-relaxed text-muted">
                  {f.description}
                </p>
                <button
                  disabled={busy}
                  className={`${button} mt-auto w-fit !border-[#cc314b] !bg-[#b9233d] text-white hover:!bg-[#ca304a]`}
                  data-fault={f.id}
                >
                  <Icon name="bolt" size={15} />
                  Inject<span className="sr-only"> {f.name}</span>
                </button>
              </article>
            ))}
          </div>
          <section
            aria-label="Random fault"
            className={`${panel} relative isolate mt-4 overflow-hidden border-signal/35 p-5 sm:p-6`}
          >
            <div className="absolute inset-y-0 right-0 -z-10 w-1/2 opacity-35">
              <Matrix id="chaos" />
            </div>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <SectionLabel icon="radar">Blind exercise</SectionLabel>
                <h2 className="mt-2 text-2xl tracking-tight">
                  Inject random fault
                </h2>
                <p className="mt-2 text-sm text-muted">
                  The selected fault won’t be revealed. Add a seed to repeat the
                  exercise.
                </p>
              </div>
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  setPendingFault({})
                }}
              >
                <label className="grid gap-1 text-sm text-muted">
                  Seed (optional)
                  <input
                    value={seed}
                    onChange={(e) => setSeed(e.target.value)}
                    inputMode="numeric"
                    pattern="-?[0-9]+"
                    placeholder="e.g. 42"
                    className="min-h-11 w-36 rounded-lg border border-strong bg-base px-3 font-mono text-sm text-white placeholder:text-faint"
                  />
                </label>
                <button
                  disabled={busy}
                  className={`${button} !border-[#cc314b] !bg-[#b9233d] text-white hover:!bg-[#ca304a]`}
                  type="submit"
                >
                  <Icon name="bolt" size={15} />
                  Inject random fault
                </button>
              </form>
            </div>
          </section>
        </main>
      )}
      <footer className="flex flex-wrap justify-between gap-2 border border-line px-4 py-3 font-mono text-xs text-faint sm:px-5">
        <span>FAULTLINE / OPERATIONS</span>
        <span>
          {connection
            ? 'SANDBOX · AGENT API / CHAOS API'
            : 'DEMO DATA · CHANGES ARE NOT SAVED'}
        </span>
      </footer>
      {notice && (
        <div
          role={notice.error ? 'alert' : 'status'}
          className={`fixed right-4 bottom-4 z-20 flex max-w-[calc(100%-32px)] items-center gap-2 rounded-lg border bg-raised py-1 pl-3 pr-1 text-sm ${notice.error ? 'border-signal/50 text-signal' : 'border-strong text-white'}`}
        >
          <Icon name={notice.error ? 'warning' : 'check'} />
          {notice.text}
          <button
            className="grid size-11 shrink-0 place-items-center rounded hover:bg-base"
            onClick={() => setNotice(undefined)}
            aria-label="Dismiss notification"
          >
            <Icon name="x" />
          </button>
        </div>
      )}
      {modal === 'connect' && (
        <Modal title="API connection" onClose={() => setModal(undefined)}>
          <form onSubmit={connect} className="grid gap-3">
            <p className="text-sm leading-relaxed text-muted">
              Demo changes stay in this tab. To use your sandbox services, enter
              their browser-accessible URLs and allow this preview origin in
              CORS.
            </p>
            <label className="grid gap-1 text-sm">
              Agent API
              <input
                required
                type="url"
                value={agentUrl}
                onChange={(e) => setAgentUrl(e.target.value)}
                className="min-h-11 rounded-lg border border-strong bg-base px-3 font-mono text-sm"
              />
            </label>
            <label className="grid gap-1 text-sm">
              Chaos API
              <input
                required
                type="url"
                value={chaosUrl}
                onChange={(e) => setChaosUrl(e.target.value)}
                className="min-h-11 rounded-lg border border-strong bg-base px-3 font-mono text-sm"
              />
            </label>
            {notice?.error && (
              <p role="alert" className="text-sm text-signal">
                {notice.text}
              </p>
            )}
            <div className="mt-1 flex flex-wrap justify-end gap-2">
              {connection && (
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => {
                    setConnection(undefined)
                    setConnected(false)
                    setState(demo)
                    setEvents(seedEvents)
                    setCatalog(faults)
                    setSelected(undefined)
                    setHiddenPrompt(undefined)
                    setExpired(undefined)
                    setModal(undefined)
                  }}
                >
                  Use demo
                </button>
              )}
              <button className={button} disabled={busy} type="submit">
                {busy ? 'Connecting…' : 'Connect'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {active && (modal === 'reset' || modal === 'fault-reset') && (
        <Modal
          title={
            modal === 'reset' ? 'Reset Control Room?' : 'Reset all faults?'
          }
          onClose={() => setModal(undefined)}
        >
          <p className="text-sm leading-relaxed text-muted">
            {modal === 'reset'
              ? 'This clears the incident history and agent timeline for the current session.'
              : 'This clears injected faults and restores the sandbox to its baseline.'}
          </p>
          <label className="mt-4 grid gap-1 text-sm">
            Type RESET to confirm
            <input
              className="min-h-11 rounded border border-strong bg-base px-3"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </label>
          <div className="mt-4 flex justify-end gap-2">
            <button className={button} onClick={() => setModal(undefined)}>
              Cancel
            </button>
            <button
              disabled={busy || typed !== 'RESET'}
              className={`${button} !border-[#cc314b] !bg-[#b9233d]`}
              onClick={async () => {
                if (modal === 'fault-reset') {
                  if (connection)
                    await post(
                      'chaos',
                      '/reset',
                      {},
                      () => undefined,
                      'All faults reset.',
                    )
                  else {
                    healthy(false)
                    audit('All simulated faults reset')
                    setNotice({ text: 'All faults reset.' })
                  }
                  setModal(undefined)
                } else if (
                  await post(
                    'agent',
                    '/reset',
                    {},
                    () => healthy(true),
                    'Control Room reset.',
                  )
                )
                  setModal(undefined)
              }}
            >
              Confirm reset
            </button>
          </div>
        </Modal>
      )}
      {active && pendingFault && (
        <Modal
          title={
            pendingFault.fault
              ? `Simulate ${pendingFault.fault.name.toLowerCase()}?`
              : 'Simulate a random fault?'
          }
          onClose={() => setPendingFault(undefined)}
        >
          <p className="text-sm text-muted">
            This affects only the local practice incident. No faults are sent to
            connected APIs.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <button
              className={button}
              onClick={() => setPendingFault(undefined)}
            >
              Cancel
            </button>
            <button
              className={`${button} !bg-[#b9233d]`}
              onClick={() => inject(pendingFault.fault)}
            >
              Confirm simulation
            </button>
          </div>
        </Modal>
      )}
      {prompt && (
        <Modal
          title={approval ? 'Approval required' : 'Attempt paused'}
          onClose={() => setHiddenPrompt(promptKey)}
        >
          <p className="text-sm text-muted">
            {approval?.reason || pause?.reason}
          </p>
          {approval && (
            <pre className="mt-3 overflow-auto rounded-lg border border-line bg-base p-3 font-mono text-sm">
              {approval.tool}
              {'\n'}
              {JSON.stringify(approval.args, null, 2)}
            </pre>
          )}
          <p className="mt-3 font-mono text-sm text-warn">
            {!remaining || expired === promptKey
              ? approval
                ? 'This approval has expired.'
                : 'This pause has expired.'
              : `${remaining}s remaining`}
          </p>
          <div className="mt-4 flex justify-end gap-2">
            {approval && (
              <button
                className={button}
                disabled={busy || !remaining || expired === promptKey}
                onClick={() => answer(false)}
              >
                Deny
              </button>
            )}
            <button
              className={button}
              disabled={busy || !remaining || expired === promptKey}
              onClick={() => answer(true)}
            >
              {approval ? 'Approve' : 'Continue'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
