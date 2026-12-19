import { readString, toRecord } from '../lib/format'
import type {
  AgentEvent,
  AgentState,
  IncidentStatus,
  IncidentSummary,
} from '../types/api'

export type Tone = 'ok' | 'bad' | 'warn' | 'info' | ''

export const PHASES = [
  ['diagnose', 'Diagnose'],
  ['policy', 'Policy'],
  ['act', 'Act'],
  ['verify', 'Verify'],
] as const

export type PhaseKey = (typeof PHASES)[number][0]

export type PhaseView = {
  key: PhaseKey
  label: string
  status: string
  summary: string
  events: AgentEvent[]
}

const META_TOOLS = new Set([
  'record_diagnosis',
  'escalate',
  'verify_recovery',
  'final_report',
])

export const INCIDENT_LABEL: Record<IncidentStatus, [Tone, string]> = {
  investigating: ['warn', 'Healing'],
  recovered: ['ok', 'Recovered'],
  partial: ['warn', 'Needs follow-up'],
  escalated: ['bad', 'Needs operator'],
}

export function stepTone(status: string): Tone {
  if (status === 'ok') return 'ok'
  if (status === 'failed' || status === 'blocked') return 'bad'
  if (status === 'running' || status === 'waiting') return 'warn'
  return ''
}

export function groupByAttempt(events: AgentEvent[]): Map<number, AgentEvent[]> {
  const groups = new Map<number, AgentEvent[]>()
  let current = 0
  for (const event of events) {
    if (event.type === 'step') current = event.attempt ?? 0
    const list = groups.get(current) ?? []
    list.push(event)
    groups.set(current, list)
  }
  return groups
}

export function phaseViews(
  attemptEvents: AgentEvent[],
  closed: boolean,
  hasApproval: boolean,
): PhaseView[] {
  const steps = attemptEvents.filter((event) => event.type === 'step')
  return PHASES.map(([key, label]) => {
    const own = steps.filter((event) => event.phase === key)
    if (key === 'act' && hasApproval) {
      const policy = steps.filter((event) => event.phase === 'policy')
      const lastPolicy = policy.at(-1)
      if (
        lastPolicy?.status === 'waiting' &&
        !own.some((event) => event.id > lastPolicy.id)
      ) {
        return {
          key,
          label,
          status: 'waiting',
          summary: 'Waiting for your approval',
          events: own,
        }
      }
    }
    if (own.length === 0) {
      return {
        key,
        label,
        status: closed ? 'not reached' : 'pending',
        summary: closed ? 'Not reached' : 'Not started',
        events: own,
      }
    }
    const last = own[own.length - 1]
    return {
      key,
      label,
      status: last.status ?? 'pending',
      summary: last.title,
      events: own,
    }
  })
}

export type ReadCall = { tool: string; why: string | null; result: string | null }

/** Read-only tool calls of one attempt (calls followed by a policy event were actions). */
export function readCalls(events: AgentEvent[]): ReadCall[] {
  const calls: ReadCall[] = []
  let why: string | null = null
  let pending: ReadCall | null = null
  for (const event of events) {
    if (event.type === 'thought') why = event.title
    else if (event.type === 'tool') {
      const name = event.title.split('(')[0]
      pending = { tool: event.title, why, result: null }
      why = null
      if (!META_TOOLS.has(name)) calls.push(pending)
    } else if (event.type === 'result' && pending && pending.result === null) {
      pending.result = event.title.split('→').at(-1)?.trim() ?? ''
    } else if (event.type === 'policy' && pending) {
      const index = calls.indexOf(pending)
      if (index >= 0) calls.splice(index, 1)
      pending = null
    }
  }
  return calls
}

export type Diagnosis = {
  rootCause: string
  evidence: string[]
  confidence: string
  plannedAction: string
}

export function readDiagnosis(value: unknown): Diagnosis | null {
  const record = toRecord(value)
  const rootCause = readString(record.root_cause)
  if (!rootCause) return null
  const evidence = Array.isArray(record.evidence)
    ? record.evidence.map((item) => String(item))
    : []
  return {
    rootCause,
    evidence,
    confidence: record.confidence == null ? '' : String(record.confidence),
    plannedAction: readString(record.planned_action),
  }
}

export type Health = { tone: Tone; label: string; sub: string }

/** One headline for the whole service: what an operator actually wants to know. */
export function healthOf(
  state: AgentState | undefined,
  healthyText = 'Customers can book and receive tickets',
): Health {
  if (!state) return { tone: '', label: 'Checking', sub: 'Connecting to the agent' }
  const last = state.canary.at(-1)
  const incident = state.incident
  if (incident?.status === 'investigating') {
    return {
      tone: 'warn',
      label: 'Healing',
      sub: `Agent is working on ${incident.id}`,
    }
  }
  if (!last) return { tone: '', label: 'Checking', sub: 'Waiting for the first check' }
  if (last.ok) {
    return {
      tone: 'ok',
      label: 'Healthy',
      sub: healthyText,
    }
  }
  const n = state.consecutive_failures
  return {
    tone: 'bad',
    label: 'Failing',
    sub: `${n} check${n === 1 ? '' : 's'} failed in a row${last.error ? ` · ${last.error}` : ''}`,
  }
}

export function incidentTitle(
  incident: IncidentSummary,
  diagnosis: Diagnosis | null,
): string {
  return diagnosis?.rootCause || incident.trigger
}

export function cut(value: unknown, n = 160): string {
  const text =
    typeof value === 'string'
      ? value
      : value === null || value === undefined
        ? ''
        : JSON.stringify(value)
  return text.length > n ? `${text.slice(0, n - 1)}…` : text
}

export function mmss(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function clock(ts: number): string {
  return new Date(ts * 1000).toLocaleTimeString('en-GB', { hour12: false })
}
