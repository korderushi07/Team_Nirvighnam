export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...init?.headers,
      },
    })
  } catch (error) {
    throw new ApiError(
      error instanceof Error ? error.message : 'Network request failed',
      0,
    )
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    payload = null
  }

  if (!response.ok) {
    const message =
      typeof payload === 'object' &&
      payload !== null &&
      'detail' in payload &&
      typeof payload.detail === 'string'
        ? payload.detail
        : `Request failed (${response.status})`
    throw new ApiError(message, response.status)
  }

  return payload as T
}

export const agentApi = {
  state: () => request<import('../types/api').AgentState>('/api/agent/state'),
  events: (after: number) =>
    request<import('../types/api').AgentEvent[]>(
      `/api/agent/events?after=${after}`,
    ),
  incidents: () =>
    request<import('../types/api').IncidentSummary[]>('/api/agent/incidents'),
  incident: (id: string) =>
    request<import('../types/api').IncidentDetail>(
      `/api/agent/incidents/${encodeURIComponent(id)}`,
    ),
  incidentEmailHistory: (id: string) =>
    request<import('../types/api').EmailDelivery[]>(
      `/api/agent/incidents/${encodeURIComponent(id)}/email-history`,
    ),
  resendIncidentEmail: (incidentId: string, emailId: string) =>
    request<import('../types/api').EmailDelivery>(
      `/api/agent/incidents/${encodeURIComponent(incidentId)}/email-history/${encodeURIComponent(emailId)}/resend`,
      {
        method: 'POST',
        body: JSON.stringify({ confirmed: true }),
      },
    ),
  mode: (mode: import('../types/api').AgentMode) =>
    request<import('../types/api').ModeResponse>('/api/agent/mode', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),
  guardrails: (body: import('../types/api').GuardrailsUpdate) =>
    request<import('../types/api').Guardrails>('/api/agent/guardrails', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  approval: (id: string, decision: 'approve' | 'deny') =>
    request<import('../types/api').ActionResponse>(
      `/api/agent/approvals/${encodeURIComponent(id)}`,
      {
        method: 'POST',
        body: JSON.stringify({ decision }),
      },
    ),
  stepMode: (on: boolean) =>
    request<import('../types/api').StepModeResponse>('/api/agent/stepmode', {
      method: 'POST',
      body: JSON.stringify({ on }),
    }),
  continueStep: () =>
    request<import('../types/api').ContinueResponse>(
      '/api/agent/stepmode/continue',
      { method: 'POST' },
    ),
  replay: (incidentId: string, jobId: string, decision: 'approve' | 'deny') =>
    request<import('../types/api').ReplayResponse>(
      `/api/agent/incidents/${encodeURIComponent(incidentId)}/replays/${encodeURIComponent(jobId)}`,
      {
        method: 'POST',
        body: JSON.stringify({ decision }),
      },
    ),
  investigate: () =>
    request<import('../types/api').InvestigateResponse>(
      '/api/agent/investigate',
      { method: 'POST' },
    ),
  reset: () =>
    request<import('../types/api').ActionResponse>('/api/agent/reset', {
      method: 'POST',
    }),
  olostepAnswer: (question: string) =>
    request<{
      ok: boolean
      error?: string
      data: unknown
      sources: string[]
    }>('/api/agent/olostep/answer', {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),
}

export const chaosApi = {
  reset: () =>
    request<import('../types/api').ActionResponse>('/api/chaos/reset', {
      method: 'POST',
    }),
}

const projectTokenKey = (id: string) => `nv.project-token.${id}`
const volatileProjectTokens = new Map<string, string>()

/** Kept per origin (all tabs of this dashboard), not per tab, so a new tab or a browser restart keeps access. */
export function saveProjectToken(id: string, token: string): boolean {
  volatileProjectTokens.set(id, token)
  try {
    window.localStorage.setItem(projectTokenKey(id), token)
    return true
  } catch {
    return false
  }
}

export function forgetProjectToken(id: string) {
  volatileProjectTokens.delete(id)
  try {
    window.localStorage.removeItem(projectTokenKey(id))
    window.sessionStorage.removeItem(projectTokenKey(id))
  } catch {
    // Storage disabled: nothing persisted.
  }
}

function readProjectToken(id: string): string {
  const key = projectTokenKey(id)
  try {
    const stored = window.localStorage.getItem(key)
    if (stored) return stored
    const legacy = window.sessionStorage.getItem(key) // tokens saved before the localStorage switch
    if (legacy) {
      window.localStorage.setItem(key, legacy)
      return legacy
    }
  } catch {
    // Storage disabled: fall back to the in-memory token of this tab.
  }
  return volatileProjectTokens.get(id) ?? ''
}

function projectRequest<T>(
  id: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const token = readProjectToken(id)
  return request<T>(`/api/agent/projects/${encodeURIComponent(id)}${path}`, {
    ...init,
    headers: {
      ...init?.headers,
      'x-project-token': token,
    },
  })
}

export const projectApi = {
  list: () =>
    request<import('../types/api').ManagedProjectSummary[]>(
      '/api/agent/projects',
    ),
  create: (body: {
    project_name: string
    github_repository: string
    project_type: string
    deployment_type: string
    health_endpoints: Record<string, string>
    health_checks?: Record<
      string,
      Partial<import('../types/api').ProjectHealthCheck>
    >
  }) =>
    request<import('../types/api').ProjectCreateResponse>(
      '/api/agent/projects',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  get: (id: string) =>
    projectRequest<import('../types/api').ManagedProject>(id, ''),
  remove: (id: string) =>
    projectRequest<{ ok: boolean; project_id: string }>(id, '', {
      method: 'DELETE',
    }),
  verifyGitHub: (id: string) =>
    projectRequest<{
      status: string
      full_name: string
      default_branch: string
      html_url: string
      checked_at: number
    }>(id, '/github/verify', { method: 'POST' }),
  testConnector: (id: string) =>
    projectRequest<{ connected: boolean; engine_version: string }>(
      id,
      '/connector/test',
      {
        method: 'POST',
      },
    ),
  discover: (id: string) =>
    projectRequest<{ services: import('../types/api').ProjectService[] }>(
      id,
      '/discover',
      {
        method: 'POST',
      },
    ),
  check: (id: string) =>
    projectRequest<import('../types/api').ProjectHealth>(id, '/check', {
      method: 'POST',
    }),
  state: (id: string) =>
    projectRequest<import('../types/api').ManagedStateResponse>(id, '/state'),
  permissions: (
    id: string,
    body: {
      service_whitelist: string[]
      healing_permissions: { restart_service: boolean }
      mode: import('../types/api').AgentMode
      confirm_autonomous: boolean
    },
  ) =>
    projectRequest<import('../types/api').ManagedProject>(id, '/permissions', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  events: (id: string, after = 0) =>
    projectRequest<import('../types/api').ProjectEvent[]>(
      id,
      `/events?after=${after}`,
    ),
  incidents: (id: string) =>
    projectRequest<import('../types/api').ProjectIncident[]>(id, '/incidents'),
  incident: (id: string, incidentId: string) =>
    projectRequest<import('../types/api').ProjectIncident>(
      id,
      `/incidents/${encodeURIComponent(incidentId)}`,
    ),
  incidentEmailHistory: (id: string, incidentId: string) =>
    projectRequest<import('../types/api').EmailDelivery[]>(
      id,
      `/incidents/${encodeURIComponent(incidentId)}/email-history`,
    ),
  resendIncidentEmail: (id: string, incidentId: string, emailId: string) =>
    projectRequest<import('../types/api').EmailDelivery>(
      id,
      `/incidents/${encodeURIComponent(incidentId)}/email-history/${encodeURIComponent(emailId)}/resend`,
      {
        method: 'POST',
        body: JSON.stringify({ confirmed: true }),
      },
    ),
  investigate: (id: string) =>
    projectRequest<{ incident: string }>(id, '/investigate', {
      method: 'POST',
    }),
  approve: (id: string, approvalId: string, decision: 'approve' | 'deny') =>
    projectRequest<{ ok: boolean }>(
      id,
      `/approvals/${encodeURIComponent(approvalId)}`,
      { method: 'POST', body: JSON.stringify({ decision }) },
    ),
  resetBreaker: (id: string) =>
    projectRequest<import('../types/api').ManagedProject>(
      id,
      '/breaker/reset',
      { method: 'POST' },
    ),
  logs: (id: string, service: string) =>
    projectRequest<{ service: string; logs: string }>(
      id,
      `/logs/${encodeURIComponent(service)}`,
    ),
}
