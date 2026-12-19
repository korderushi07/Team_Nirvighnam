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
  mode: (mode: import('../types/api').AgentMode) =>
    request<import('../types/api').ModeResponse>('/api/agent/mode', {
      method: 'POST',
      body: JSON.stringify({ mode }),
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
}

export const chaosApi = {
  reset: () =>
    request<import('../types/api').ActionResponse>('/api/chaos/reset', {
      method: 'POST',
    }),
}
