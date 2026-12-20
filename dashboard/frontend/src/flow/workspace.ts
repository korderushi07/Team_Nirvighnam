/** Workspace-wide view of every project (Projects page, project switcher, search, notifications). */
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAgentState } from '../hooks/useAgent'
import { forgetProjectToken, projectApi } from '../lib/api'
import type { AgentMode, ManagedProjectSummary, ManagedStateResponse } from '../types/api'
import { useServiceLinks } from './config'
import { healthOf, type Tone } from './incident'
import { legacyServices, managedHealth, managedServices, type ProjectKind } from './model'
import { removeProject, useProjects } from './store'

export type WorkspaceProject = {
  id: string
  name: string
  kind: ProjectKind
  url: string
  environment: string
  mode: AgentMode | null
  setupDone: boolean
  tone: Tone
  status: string
  services: number | null
  healthyServices: number | null
  activeIncidents: number | null
  pendingApprovals: number
  lastActivity: number | null
  created: number
  repository: string | null
  loading: boolean
  error: string | null
}

export type Notice = {
  id: string
  tone: Tone
  title: string
  sub: string
  to: string
  ts: number | null
}

export const managedStateKey = (id: string) => ['managed-project-state', id]

function host(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

export function useWorkspace() {
  const local = useProjects().filter((p) => !p.backendManaged)
  const links = useServiceLinks()
  const agent = useAgentState()
  const list = useQuery({
    queryKey: ['managed-projects'],
    queryFn: projectApi.list,
    refetchInterval: 10000,
  })
  const managed: ManagedProjectSummary[] = (list.data ?? []).filter(
    (p) => p.project_type !== 'ticketnest_legacy',
  )
  const states = useQueries({
    queries: managed.map((p) => ({
      queryKey: managedStateKey(p.project_id),
      queryFn: () => projectApi.state(p.project_id),
      refetchInterval: 10000,
      retry: false,
    })),
  })

  const state = agent.data
  const offline = agent.isError
  const health = healthOf(state)
  const legacyRows = legacyServices(state)

  const projects: WorkspaceProject[] = [
    ...local.map((p): WorkspaceProject => ({
      id: p.id,
      name: p.name,
      kind: 'legacy',
      url: p.url || links.shop_url,
      environment: 'Docker Compose · local',
      mode: state?.mode ?? p.mode,
      setupDone: p.setupDone,
      tone: !p.setupDone ? 'warn' : offline ? 'bad' : health.tone,
      status: !p.setupDone ? 'Setup required' : offline ? 'Agent offline' : health.label,
      services: state ? legacyRows.length : null,
      healthyServices: state ? legacyRows.filter((s) => s.health === 'healthy').length : null,
      activeIncidents: state ? (state.incident?.status === 'investigating' ? 1 : 0) : null,
      pendingApprovals: state?.approvals.length ?? 0,
      lastActivity: state?.canary.at(-1)?.ts ?? null,
      created: p.created / 1000,
      repository: null,
      loading: agent.isLoading,
      error: offline ? agent.error.message : null,
    })),
    ...managed.map((summary, index): WorkspaceProject => {
      const query = states[index]
      const data = query?.data as ManagedStateResponse | undefined
      const project = data?.project
      const rows = project ? managedServices(project, data?.health ?? null) : []
      const h = project ? managedHealth(project, data?.health ?? null, data?.incidents ?? []) : null
      const setupDone =
        summary.monitoring_status === 'monitoring' || summary.monitoring_status === 'degraded'
      const endpoint = project ? Object.values(project.health_endpoints)[0] : undefined
      const lastEvent = Math.max(
        data?.health?.checked_at ?? 0,
        ...(data?.incidents ?? []).map((i) => i.ended ?? i.started),
      )
      return {
        id: summary.project_id,
        name: summary.project_name,
        kind: 'managed',
        url: endpoint ?? '',
        environment: `${summary.deployment_type === 'docker-compose' ? 'Docker Compose' : summary.deployment_type} · local`,
        mode: summary.mode,
        setupDone,
        tone: summary.breaker_tripped ? 'bad' : !setupDone ? 'warn' : (h?.tone ?? ''),
        status: summary.breaker_tripped
          ? 'Restarts paused'
          : !setupDone
            ? 'Setup required'
            : (h?.label ?? (summary.monitoring_status === 'degraded' ? 'Failing' : 'Checking')),
        services: project ? rows.length : null,
        healthyServices: project ? rows.filter((s) => s.health === 'healthy').length : null,
        activeIncidents: data ? data.incidents.filter((i) => i.status === 'investigating').length : null,
        pendingApprovals: data
          ? data.incidents.filter((i) => i.status === 'investigating' && i.approval?.status === 'pending').length
          : 0,
        lastActivity: lastEvent > 0 ? lastEvent : null,
        created: summary.created_at,
        repository: project?.github_repository ?? null,
        loading: query?.isLoading ?? true,
        error: query?.error ? query.error.message : null,
      }
    }),
  ]

  const notices: Notice[] = []
  for (const p of projects) {
    if (p.kind === 'legacy' && p.setupDone) {
      if (offline)
        notices.push({ id: `${p.id}-offline`, tone: 'bad', title: `${p.name}: agent offline`, sub: 'The healer API is unreachable', to: `/p/${p.id}`, ts: null })
      if (state?.incident?.status === 'investigating')
        notices.push({ id: `${p.id}-${state.incident.id}`, tone: 'warn', title: `${p.name}: ${state.incident.id} healing`, sub: state.incident.trigger, to: `/p/${p.id}/incidents/${state.incident.id}`, ts: state.incident.started })
      if (state?.incident?.status === 'escalated' && state.incident.ended && (state.canary.at(-1)?.ts ?? 0) - state.incident.ended < 3600)
        notices.push({ id: `${p.id}-${state.incident.id}-esc`, tone: 'bad', title: `${p.name}: ${state.incident.id} needs an operator`, sub: state.incident.escalation_reason ?? state.incident.trigger, to: `/p/${p.id}/incidents/${state.incident.id}`, ts: state.incident.ended })
      for (const a of state?.approvals ?? [])
        notices.push({ id: `${p.id}-${a.id}`, tone: 'warn', title: `${p.name}: approval needed`, sub: `${a.tool} · ${a.reason}`, to: `/p/${p.id}/healer`, ts: a.ts })
    }
    if (p.kind === 'managed') {
      if (p.status === 'Restarts paused')
        notices.push({ id: `${p.id}-breaker`, tone: 'bad', title: `${p.name}: restarts paused`, sub: 'The restart circuit breaker tripped', to: `/p/${p.id}`, ts: null })
      else if (p.setupDone && p.tone === 'bad')
        notices.push({ id: `${p.id}-failing`, tone: 'bad', title: `${p.name}: health checks failing`, sub: `${p.healthyServices ?? 0}/${p.services ?? 0} services healthy`, to: `/p/${p.id}/monitoring`, ts: p.lastActivity })
      if (p.activeIncidents)
        notices.push({ id: `${p.id}-active`, tone: 'warn', title: `${p.name}: ${p.activeIncidents} active incident${p.activeIncidents === 1 ? '' : 's'}`, sub: 'The agent is investigating', to: `/p/${p.id}/incidents`, ts: null })
      if (p.pendingApprovals)
        notices.push({ id: `${p.id}-approval`, tone: 'warn', title: `${p.name}: approval needed`, sub: 'A restart is waiting for your decision', to: `/p/${p.id}`, ts: null })
    }
  }

  return {
    projects,
    notices,
    loading: list.isLoading,
    registryError: list.isError ? list.error.message : null,
    host,
  }
}

/**
 * Remove a project from the workspace. A registered (managed) project is deleted on the agent, which
 * stops monitoring it and erases its stored incidents and reports; a local entry is only forgotten here.
 * Running containers are never touched.
 */
export function useRemoveProject(onRemoved?: (id: string) => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, kind }: { id: string; kind: ProjectKind }) => {
      if (kind === 'managed') await projectApi.remove(id)
      return id
    },
    onSuccess: (id) => {
      removeProject(id)
      forgetProjectToken(id)
      client.removeQueries({ queryKey: managedStateKey(id) })
      client.removeQueries({ queryKey: ['managed-project-events', id] })
      void client.invalidateQueries({ queryKey: ['managed-projects'] })
      onRemoved?.(id)
    },
  })
}

export function confirmRemoveProject(name: string, kind: ProjectKind) {
  return window.confirm(
    kind === 'managed'
      ? `Remove ${name}? Nirvighnam stops monitoring it and deletes its incidents, activity and reports. ` +
          'Its running containers are not touched.'
      : `Remove ${name}? Its setup is forgotten; the running service is not touched.`,
  )
}
