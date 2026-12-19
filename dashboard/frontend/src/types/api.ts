export type AgentMode = 'shadow' | 'approval' | 'autonomous'

export type IncidentStatus =
  'investigating' | 'recovered' | 'partial' | 'escalated'

export type ContainerStatus = {
  state: string
  restarts?: number
  started_at?: string
  exit_code?: number
  error?: string
}

export type CanaryResult = {
  ts: number
  ok: boolean
  error?: string
  step?: string
  latency_s?: number | null
}

export type IncidentSummary = {
  id: string
  status: IncidentStatus
  trigger: string
  mode: AgentMode
  first_failure: number
  started: number
  ended: number | null
  actions: number
  has_brief: boolean
  attempt: number
  max_attempts: number
  escalation_reason?: string | null
}

export type Approval = {
  id: string
  incident: string
  tool: string
  args: unknown
  reason: string
  status: 'pending'
  ts: number
}

export type AgentState = {
  mode: AgentMode
  busy: boolean
  suppressed: boolean
  llm: string
  llm_provider: string
  llm_ok: boolean | null
  llm_error?: string | null
  code_hash?: string
  incident: IncidentSummary | null
  canary: CanaryResult[]
  consecutive_failures: number
  containers: Record<string, ContainerStatus> | { error: string }
  queue: { depth: number; dead_letter: number } | { error: string }
  orders: Array<{ ticket_status: string; n: number }> | { error: string }
  approvals: Approval[]
  approval_timeout_s: number
  heal_max_attempts: number
  step_through: boolean
  pause: {
    incident: string
    tool: string
    args: unknown
    why: string
    ts: number
    deadline: number
  } | null
  policy_rules: Record<string, string>
  watcher: { symptom: string | null; error: string | null }
}

export type AgentEvent = {
  id: number
  ts: number
  type: string
  title: string
  detail: unknown
  incident: string | null
  attempt?: number
  phase?: string
  status?: string
}

export type IncidentAttempt = {
  n: number
  phases: Array<{
    phase: string
    status: string
    title: string
    ts: number
  }>
  action: unknown
  verdict: unknown
  diagnosis: unknown
  end: number | null
}

export type IncidentDetail = IncidentSummary & {
  brief: string | null
  handoff: unknown
  attempts: IncidentAttempt[]
}

export type ModeResponse = { mode: AgentMode }
export type StepModeResponse = { step_through: boolean }
export type ContinueResponse = { continued: boolean }
export type ActionResponse = { ok: boolean }
export type InvestigateResponse = { incident: string }
export type ReplayResponse = Record<string, unknown>
