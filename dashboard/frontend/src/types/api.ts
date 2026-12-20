export type AgentMode = 'shadow' | 'approval' | 'autonomous'

export type IncidentStatus =
  'investigating' | 'recovered' | 'partial' | 'escalated'

export type EmailDeliveryStatus = 'PENDING' | 'PROCESSING' | 'SENT' | 'FAILED'

export type EmailDelivery = {
  id: string
  project_id: string
  incident_id: string
  escalation_event_id: string
  parent_id: string | null
  recipient_email: string
  subject: string
  email_status: EmailDeliveryStatus
  trigger_reason: string
  pdf_filename: string | null
  csv_filename: string | null
  triggered_at: number
  sent_at: number | null
  failure_stage: string | null
  failure_reason: string | null
  report_error: string | null
  delivery_error: string | null
  attempt_number: number
  created_at: number
  updated_at: number
}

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
  guardrails?: Guardrails
  watcher: { symptom: string | null; error: string | null }
}

export type GuardrailsUpdate = {
  disabled: string[]
  max_actions: number
  max_restarts: number
}

export type Guardrails = GuardrailsUpdate & {
  locked: string[]
  editable: string[]
  limits: { max_actions: [number, number]; max_restarts: [number, number] }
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

export type ManagedProject = {
  project_id: string
  project_name: string
  github_repository: string
  project_type: string
  deployment_type: string
  connector_id: string
  discovered_services: ProjectService[]
  service_whitelist: string[]
  health_endpoints: Record<string, string>
  health_checks?: Record<string, ProjectHealthCheck>
  consecutive_failures?: number
  restart_breaker?: {
    tripped: boolean
    service: string
    at: number
    reason: string
  } | null
  monitoring_status: string
  healing_permissions: { restart_service: boolean }
  created_at: number
  connection_status: string
  mode: AgentMode
  github: {
    status: string
    branch: string | null
    full_name?: string
    html_url?: string
    checked_at: number | null
  }
  connector: {
    status: string
    engine_version: string | null
    checked_at: number | null
    error?: string
  }
  latest_health: ProjectHealth | null
  health_history: ProjectHealth[]
}

export type ProjectHealthCheck = {
  expect_status: number
  expect_json: Record<string, string | number | boolean>
  expect_text: string | null
}

/** What GET /projects returns without a project token (redacted). */
export type ManagedProjectSummary = Pick<
  ManagedProject,
  | 'project_id'
  | 'project_name'
  | 'project_type'
  | 'deployment_type'
  | 'mode'
  | 'monitoring_status'
  | 'connection_status'
  | 'created_at'
> & { breaker_tripped: boolean }

export type ProjectService = {
  service: string
  container_id?: string
  container_name?: string
  state: string
  health: string
  restarts: number | null
  exit_code?: number
  started_at?: string
}

export type ProjectHealthService = {
  service: string
  container: ProjectService
  http: {
    configured: boolean
    ok: boolean
    status_code?: number
    latency_ms?: number
    application?: {
      status?: string
      name?: string
      runtime?: string
      framework?: string
    }
    database?: { status?: string; engine?: string; complaint_count?: number }
    error?: string
    problems?: string[]
  }
  healthy: boolean
}

export type ProjectHealth = {
  checked_at: number
  docker: { connected: boolean; engine_version?: string; error?: string }
  services: ProjectHealthService[]
  healthy: boolean
}

export type ProjectIncident = {
  id: string
  project_id: string
  status: IncidentStatus
  mode: AgentMode
  trigger: string
  started: number
  ended: number | null
  summary?: string
  escalation_reason?: string | null
  diagnosis?: {
    root_cause?: string
    evidence?: string[]
    confidence?: number
    planned_action?: string
  } | null
  evidence?: unknown
  proposal?: { tool: string; args: Record<string, string> } | null
  verifier?: {
    passed: boolean
    checked_at: number
    checks: {
      docker_connected?: boolean
      services?: Array<{
        service: string
        container_running: boolean
        container_health: string
        restart_count: number | null
        http_status: number | undefined
        application?: {
          status?: string
          name?: string
          runtime?: string
          framework?: string
        } | null
        database?: {
          status?: string
          engine?: string
          complaint_count?: number
        } | null
        passed: boolean
      }>
    } | null
  } | null
  handoff?: {
    reason?: string
    still_broken?: string
    next_steps_for_operator?: string
  } | null
  approval?: {
    id: string
    status: string
    service: string
    created_at: number
    timeout_s: number
  } | null
  timeline?: Array<{ ts: number; type: string; title: string; data?: unknown }>
}

export type ProjectEvent = {
  id: number
  ts: number
  type: string
  title: string
  data: unknown
}

export type ProjectCreateResponse = {
  project: ManagedProject
  project_token: string
}

/** GET /projects/{id}/state */
export type ManagedStateResponse = {
  project: ManagedProject
  health: ProjectHealth | null
  health_history: ProjectHealth[]
  incidents: ProjectIncident[]
}
