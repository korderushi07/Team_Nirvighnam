import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Navigate,
  Outlet,
  useLocation,
  useOutletContext,
  useParams,
} from 'react-router-dom'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { agentApi, projectApi } from '../lib/api'
import {
  agentKeys,
  useAgentIncident,
  useAgentIncidents,
  useAgentState,
} from '../hooks/useAgent'
import { useEventStream } from '../hooks/useEventStream'
import type {
  AgentEvent,
  AgentMode,
  AgentState,
  IncidentDetail,
  IncidentSummary,
  ManagedStateResponse,
} from '../types/api'
import { useServiceLinks } from './config'
import { cut, healthOf } from './incident'
import { Ago, ErrorState, LoadingState, Pill } from './kit'
import { CheckError } from './ManagedProject'
import {
  buildActivity,
  legacyChecks,
  legacyIncident,
  legacyServices,
  managedActivity,
  managedChecks,
  managedHealth,
  managedIncident,
  managedServices,
  type IncidentView,
  type CheckPoint,
  type ProjectView,
} from './model'
import { Frame, PROJECT_PAGES, type Crumb } from './shell'
import { useProject, type Project } from './store'
import { Icon } from './ui'
import { managedStateKey } from './workspace'

/* ------------------------------------------------------------------ contexts */

/** Operations of the TicketNest healer, used by the shared incident widgets. */
export type LegacyBackend = {
  setMode: (mode: AgentMode) => Promise<unknown>
  refresh: () => void
  healthyText: string
  metrics: Array<{ label: string; value: ReactNode; tone?: string }>
  useIncidentDetail: (
    id: string,
    enabled?: boolean,
  ) => IncidentDetail | undefined
  investigate: () => Promise<unknown>
  approve: (id: string, decision: 'approve' | 'deny') => Promise<unknown>
  continueStep: () => Promise<unknown>
  replay: (
    incidentId: string,
    jobId: string,
    decision: 'approve' | 'deny',
  ) => Promise<unknown>
  sidePanel?: ReactNode
  settingsPanel?: ReactNode
  supportsLocalEdit: boolean
  supportsStepThrough: boolean
  supportsTestEnvironment: boolean
}

export type ProjectContext = {
  project: Project
  state: AgentState | undefined
  offline: boolean
  events: AgentEvent[]
  resetEvents: () => void
  incidents: IncidentSummary[]
  toast: (message: string) => void
  backend: LegacyBackend
}

export type ProjectActions = {
  investigate: () => Promise<unknown>
  approve: (
    approvalId: string,
    decision: 'approve' | 'deny',
  ) => Promise<unknown>
  check: (() => Promise<unknown>) | null
  setMode: ((mode: AgentMode) => Promise<unknown>) | null
  refresh: () => void
}

export type ShellContext = {
  view: ProjectView
  actions: ProjectActions
  toast: (message: string) => void
  legacy: ProjectContext | null
  managed: ManagedStateResponse | null
}

export function useShell() {
  return useOutletContext<ShellContext>()
}

/** The TicketNest context. Only valid inside a legacy project. */
export function useProjectContext(): ProjectContext {
  const shell = useShell()
  if (!shell.legacy)
    throw new Error('This view needs the TicketNest agent context')
  return shell.legacy
}

/* ------------------------------------------------------------------ helpers */

const histories = new Map<string, CheckPoint[]>()

/** Keeps every check seen since the page opened (the APIs only return a short recent window). */
function useCheckHistory(key: string, recent: CheckPoint[]): CheckPoint[] {
  const last = recent.at(-1)?.ts ?? 0
  return useMemo(() => {
    const known = histories.get(key) ?? []
    const byTs = new Map(known.map((c) => [c.ts, c]))
    for (const c of recent) byTs.set(c.ts, c)
    const merged = [...byTs.values()].sort((a, b) => a.ts - b.ts).slice(-720)
    histories.set(key, merged)
    return merged
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, last, recent.length])
}

function useToast() {
  const [message, setMessage] = useState('')
  const toast = useCallback((next: string) => {
    setMessage(next)
    window.setTimeout(() => setMessage(''), 2600)
  }, [])
  return [message, toast] as const
}

function pageLabel(pathname: string): string | null {
  const seg = pathname.split('/')[3] ?? ''
  for (const group of PROJECT_PAGES)
    for (const item of group.items) if (item.path === seg) return item.label
  return null
}

export function visitUrl(endpoint: string | null | undefined): string | null {
  if (!endpoint) return null
  try {
    const url = new URL(endpoint.replace('host.docker.internal', 'localhost'))
    return url.origin
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ chrome */

function ProjectChrome({
  view,
  loading,
  error,
  children,
  message,
}: {
  view: Pick<
    ProjectView,
    | 'id'
    | 'name'
    | 'health'
    | 'environment'
    | 'mode'
    | 'url'
    | 'repository'
    | 'lastActivity'
  > &
    Partial<Pick<ProjectView, 'kind' | 'incidents' | 'approvals'>>
  loading?: boolean
  error?: ReactNode
  children: ReactNode
  message: string
}) {
  const location = useLocation()
  const { incidentId } = useParams()
  const [resolution, setResolution] = useState<IncidentView | null>(null)
  const seenStatuses = useRef(new Map<string, IncidentView['status']>())
  const closeResolution = useCallback(() => setResolution(null), [])
  const page = pageLabel(location.pathname)
  useEffect(() => {
    const completed = (view.incidents ?? []).filter((incident) => {
      const previousStatus = seenStatuses.current.get(incident.id)
      seenStatuses.current.set(incident.id, incident.status)
      return (
        previousStatus === 'investigating' &&
        incident.status !== 'investigating'
      )
    })
    if (completed.length) {
      completed.sort((a, b) => (b.ended ?? b.started) - (a.ended ?? a.started))
      setResolution(completed[0])
    }
  }, [view.incidents])
  const crumbs: Crumb[] = [
    { label: 'Projects', to: '/projects' },
    { label: view.name, to: `/p/${view.id}` },
  ]
  if (page && page !== 'Overview')
    crumbs.push({
      label: page,
      to: `/p/${view.id}/${location.pathname.split('/')[3]}`,
    })
  if (incidentId)
    crumbs.push({
      label:
        incidentId.length > 18 ? `${incidentId.slice(0, 18)}…` : incidentId,
    })
  if (!page || page === 'Overview') crumbs.push({ label: 'Overview' })
  const visit = view.url
  return (
    <Frame
      crumbs={crumbs}
      project={{
        id: view.id,
        name: view.name,
        activeIncidents: view.incidents?.filter(
          (i) => i.status === 'investigating',
        ).length,
        pendingApprovals: view.approvals?.length,
      }}
    >
      <div className="proj-head">
        <span className="project-icon lg" aria-hidden="true">
          {view.name.charAt(0).toUpperCase()}
        </span>
        <div className="proj-id">
          <div className="title-block">
            <h1>{view.name}</h1>
            <Pill tone={view.health.tone} live={view.health.tone === 'warn'}>
              {view.health.label}
            </Pill>
          </div>
          <div className="proj-meta">
            {visit ? (
              <span className="mono">{visit.replace(/^https?:\/\//, '')}</span>
            ) : null}
            <span>{view.environment}</span>
            {view.kind ? (
              <span className="connection-type">
                Connection:{' '}
                {view.kind === 'managed'
                  ? 'Project-scoped local Docker'
                  : 'Local Agent API'}
              </span>
            ) : null}
            {view.mode ? <span>Mode: {view.mode}</span> : null}
            {view.repository ? (
              <a
                className="link"
                href={view.repository}
                target="_blank"
                rel="noreferrer"
              >
                <Icon.Github size={13} />{' '}
                {view.repository.replace(
                  /^https?:\/\/(www\.)?github\.com\//,
                  '',
                )}
              </a>
            ) : null}
            <span>
              Last activity <Ago ts={view.lastActivity} fallback="none yet" />
            </span>
          </div>
        </div>
        <span className="grow" />
        {visit ? (
          <a
            className="btn sm"
            href={visit}
            target="_blank"
            rel="noopener noreferrer"
          >
            Visit app <Icon.External size={14} />
          </a>
        ) : null}
      </div>
      {loading ? <LoadingState label="Loading project…" /> : null}
      {error}
      <motion.div
        key={location.pathname}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
      >
        {children}
      </motion.div>
      {message ? (
        <div className="toast" role="status">
          {message}
        </div>
      ) : null}
      {resolution ? (
        <IncidentResolutionDialog
          incident={resolution}
          onClose={closeResolution}
        />
      ) : null}
    </Frame>
  )
}

function IncidentResolutionDialog({
  incident,
  onClose,
}: {
  incident: IncidentView
  onClose: () => void
}) {
  const closeButton = useRef<HTMLButtonElement>(null)
  const selfHealed =
    incident.status === 'recovered' &&
    incident.verification?.passed === true &&
    incident.verification.verdict !== 'partial'
  const partiallyResolved = incident.status === 'partial'
  let variant = 'operator'
  let title = 'Needs operator'
  let summary =
    incident.escalationReason ||
    incident.handoff?.reason ||
    'The agent escalated this incident for operator review.'

  if (selfHealed) {
    variant = 'ok'
    title = 'Self-healed'
    summary =
      incident.verification?.why ||
      'Independent verification confirmed recovery.'
  } else if (partiallyResolved) {
    variant = 'partial'
    title = 'Partially resolved · operator follow-up needed'
    summary = incident.handoff?.stillBroken
      ? `Still needs attention: ${incident.handoff.stillBroken}`
      : 'The incident was only partially resolved. Operator follow-up is required.'
  } else if (incident.status === 'recovered') {
    summary =
      incident.verification?.verdict === 'partial'
        ? 'The verifier reported partial recovery. Operator review is required.'
        : incident.verification?.passed === false
          ? `Recovery verification failed${incident.verification.why ? `: ${incident.verification.why}` : '.'}`
          : 'Recovery was not independently verified. Operator review is required.'
  }

  useEffect(() => {
    closeButton.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.key === 'Tab') {
        event.preventDefault()
        closeButton.current?.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [incident.id, onClose])

  return (
    <div className="resolution-overlay">
      <section
        className={`resolution-dialog ${variant}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="incident-resolution-title"
        aria-describedby="incident-resolution-summary"
      >
        <div className={`resolution-mark ${variant}`} aria-hidden="true">
          {selfHealed ? 'OK' : '!'}
        </div>
        <div className="resolution-body">
          <span className="resolution-eyebrow">Healing process completed</span>
          <h2 id="incident-resolution-title">{title}</h2>
          <p id="incident-resolution-summary">{summary}</p>
          {incident.trigger ? (
            <p className="resolution-trigger">
              <b>Incident:</b> {incident.trigger}
            </p>
          ) : null}
          {incident.handoff?.next ? (
            <p className="resolution-next">
              <b>Recommended next step:</b> {incident.handoff.next}
            </p>
          ) : null}
          <div className="resolution-meta">
            Incident <code>{incident.id}</code>
          </div>
          <button
            ref={closeButton}
            type="button"
            className="btn sm"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </section>
    </div>
  )
}

/* ------------------------------------------------------------------ dispatch */

export function ProjectLayout() {
  const { id } = useParams()
  const cached = useProject(id)
  const projects = useQuery({
    queryKey: ['managed-projects'],
    queryFn: projectApi.list,
    enabled: !cached || Boolean(cached.backendManaged),
  })
  const isManaged =
    cached?.backendManaged ||
    projects.data?.some(
      (item) =>
        item.project_id === id && item.project_type !== 'ticketnest_legacy',
    )
  if (!cached && projects.isLoading) {
    return (
      <Frame
        crumbs={[
          { label: 'Projects', to: '/projects' },
          { label: id ?? 'Project' },
        ]}
      >
        <LoadingState label="Loading project…" />
      </Frame>
    )
  }
  if (!cached && !isManaged) {
    return (
      <Frame
        crumbs={[
          { label: 'Projects', to: '/projects' },
          { label: id ?? 'Project' },
        ]}
      >
        <ErrorState
          title="Project not found"
          message={
            projects.isError
              ? `The project registry is unavailable: ${projects.error.message}`
              : `No project with id “${id}” exists in this workspace.`
          }
        />
      </Frame>
    )
  }
  return isManaged ? <ManagedProjectLayout /> : <LegacyProjectLayout />
}

/* ------------------------------------------------------------------ TicketNest (legacy healer) */

function LegacyProjectLayout() {
  const { id } = useParams()
  const project = useProject(id)
  const links = useServiceLinks()
  const client = useQueryClient()
  const stateQuery = useAgentState()
  const incidentsQuery = useAgentIncidents()
  const stream = useEventStream()
  const [message, toast] = useToast()
  const summaries = useMemo(
    () => incidentsQuery.data ?? [],
    [incidentsQuery.data],
  )
  const details = useQueries({
    queries: summaries.map((s) => ({
      queryKey: agentKeys.incident(s.id),
      queryFn: () => agentApi.incident(s.id),
      refetchInterval: s.status === 'investigating' ? 2000 : (false as const),
      staleTime: s.status === 'investigating' ? 0 : 60_000,
    })),
  })
  const state = stateQuery.data
  const checks = useCheckHistory('legacy', legacyChecks(state))

  const refresh = useCallback(() => {
    void client.invalidateQueries({ queryKey: agentKeys.state })
    void client.invalidateQueries({ queryKey: agentKeys.incidents })
  }, [client])

  if (!project) return <Navigate to="/projects" replace />
  if (!project.setupDone)
    return <Navigate to={`/p/${project.id}/setup`} replace />

  const offline = stateQuery.isError
  const canary = state?.canary ?? []
  const latencies = canary
    .filter((c) => c.ok && c.latency_s != null)
    .map((c) => c.latency_s as number)
  const queue = state && !('error' in state.queue) ? state.queue : null
  const orders =
    state && Array.isArray(state.orders)
      ? state.orders.reduce((n, r) => n + Number(r.n), 0)
      : null

  const backend: LegacyBackend = {
    setMode: agentApi.mode,
    refresh,
    healthyText: 'Customers can book and receive tickets',
    metrics: [
      {
        label: 'Latency',
        value: latencies.length
          ? `${(latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(2)}s`
          : '–',
      },
      { label: 'Queue', value: queue ? queue.depth : '–' },
      {
        label: 'Dead-letter',
        value: queue ? queue.dead_letter : '–',
        tone: queue?.dead_letter ? 'warn' : '',
      },
      { label: 'Orders', value: orders ?? '–' },
    ],
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useIncidentDetail: (incidentId, enabled = true) =>
      useAgentIncident(incidentId, enabled).data,
    investigate: agentApi.investigate,
    approve: agentApi.approval,
    continueStep: agentApi.continueStep,
    replay: agentApi.replay,
    supportsLocalEdit: true,
    supportsStepThrough: true,
    supportsTestEnvironment: true,
  }

  const services = legacyServices(state)
  const names = services.map((s) => s.name)
  const detailById = new Map(details.map((d) => [d.data?.id, d.data]))
  const health = offline
    ? {
        tone: 'bad' as const,
        label: 'Agent offline',
        sub: 'Cannot reach the agent API',
      }
    : healthOf(state, backend.healthyText)
  const activity = buildActivity(
    stream.events.map((e) => ({
      id: e.id,
      ts: e.ts,
      type: e.type,
      title: e.title,
      detail: e.detail,
      incident: e.incident,
    })),
  )

  const view: ProjectView = {
    kind: 'legacy',
    id: project.id,
    name: project.name,
    url: project.url || links.shop_url,
    repository: null,
    environment: 'Docker Compose · local',
    mode: state?.mode ?? null,
    health,
    services,
    checks,
    checkSource: 'Customer-journey canary (books a ticket end to end)',
    incidents: [...summaries]
      .reverse()
      .map((s) =>
        legacyIncident(s, detailById.get(s.id), stream.events, names),
      ),
    activity,
    approvals: (state?.approvals ?? []).map((a) => ({
      id: a.id,
      incident: a.incident,
      action: `${a.tool}(${cut(a.args, 80)})`,
      reason: a.reason,
      ts: a.ts,
      timeoutS: state?.approval_timeout_s ?? 0,
    })),
    agent: {
      model: state?.llm ?? null,
      provider: state?.llm_provider ?? null,
      ready: state?.llm_ok ?? null,
      error: state?.llm_error ?? null,
      busy: Boolean(state?.busy),
      stepThrough: state?.step_through ?? null,
      rules: state ? Object.entries(state.policy_rules) : [],
      allowedActions: [],
      breaker: null,
    },
    queue: queue ? { depth: queue.depth, dead: queue.dead_letter } : null,
    orders,
    watcher: state?.watcher.symptom ?? null,
    lastActivity:
      Math.max(canary.at(-1)?.ts ?? 0, stream.events.at(-1)?.ts ?? 0) || null,
  }

  const legacy: ProjectContext = {
    project,
    state,
    offline,
    events: stream.events,
    resetEvents: stream.reset,
    incidents: summaries,
    toast,
    backend,
  }
  const context: ShellContext = {
    view,
    toast,
    legacy,
    managed: null,
    actions: {
      investigate: agentApi.investigate,
      approve: agentApi.approval,
      check: null,
      setMode: agentApi.mode,
      refresh,
    },
  }

  return (
    <ProjectChrome
      view={view}
      message={message}
      error={
        offline ? (
          <ErrorState
            title="Cannot reach the agent"
            message="Make sure the agent container is running. This page reconnects by itself."
            retry={refresh}
          />
        ) : null
      }
    >
      <Outlet context={context} />
    </ProjectChrome>
  )
}

/* ------------------------------------------------------------------ registered (managed) projects */

function ManagedProjectLayout() {
  const { id = '' } = useParams()
  const client = useQueryClient()
  const [message, toast] = useToast()
  const stateQuery = useQuery({
    queryKey: managedStateKey(id),
    queryFn: () => projectApi.state(id),
    enabled: Boolean(id),
    refetchInterval: 3000,
  })
  const eventsQuery = useQuery({
    queryKey: ['managed-project-events', id],
    queryFn: () => projectApi.events(id),
    enabled: Boolean(id),
    refetchInterval: 3000,
  })
  const data = stateQuery.data
  const events = useMemo(() => eventsQuery.data ?? [], [eventsQuery.data])
  const checks = useCheckHistory(
    `managed-${id}`,
    data ? managedChecks(data.health_history ?? [], events) : [],
  )
  const refresh = useCallback(() => {
    void client.invalidateQueries({ queryKey: managedStateKey(id) })
    void client.invalidateQueries({ queryKey: ['managed-project-events', id] })
  }, [client, id])

  if (!data) {
    return (
      <ProjectChrome
        message={message}
        loading={stateQuery.isLoading}
        error={
          stateQuery.isError ? (
            <CheckError message={stateQuery.error.message} />
          ) : null
        }
        view={{
          kind: 'managed',
          id,
          name: id,
          health: {
            tone: '',
            label: stateQuery.isError ? 'Unavailable' : 'Loading',
            sub: '',
          },
          environment: 'Docker Compose · local',
          mode: null,
          url: '',
          repository: null,
          lastActivity: null,
        }}
      >
        {null}
      </ProjectChrome>
    )
  }

  const project = data.project
  const services = managedServices(project, data.health)
  const names = services.map((s) => s.name)
  const incidents = [...data.incidents]
    .sort((a, b) => b.started - a.started)
    .map((i) => managedIncident(i, names))
  const endpoint = Object.values(project.health_endpoints)[0]
  const view: ProjectView = {
    kind: 'managed',
    id,
    name: project.project_name,
    url: visitUrl(endpoint) ?? '',
    repository: project.github.html_url ?? project.github_repository,
    environment: `${project.deployment_type === 'docker-compose' ? 'Docker Compose' : project.deployment_type} · local`,
    mode: project.mode,
    health: managedHealth(project, data.health, data.incidents),
    services,
    checks,
    checkSource: `HTTP health rules + container state (${Object.values(project.health_endpoints).join(', ') || 'no endpoint'})`,
    incidents,
    activity: managedActivity(events),
    approvals: data.incidents
      .filter(
        (i) =>
          i.status === 'investigating' &&
          i.approval?.status === 'pending' &&
          i.approval,
      )
      .map((i) => ({
        id: i.approval!.id,
        incident: i.id,
        action: `restart_service(${i.approval!.service})`,
        reason: i.diagnosis?.root_cause ?? i.trigger,
        ts: i.approval!.created_at,
        timeoutS: i.approval!.timeout_s,
      })),
    agent: {
      model: 'Gemini (project healer)',
      provider: 'gemini',
      ready: null,
      error: null,
      busy: data.incidents.some((i) => i.status === 'investigating'),
      stepThrough: null,
      rules: [],
      allowedActions: [
        'get_status (read)',
        'get_logs (read)',
        'record_diagnosis',
        'escalate',
        ...(project.healing_permissions.restart_service
          ? [
              `restart_service → ${project.service_whitelist.join(', ') || 'no allowlisted service'}`,
            ]
          : []),
      ],
      breaker: project.restart_breaker
        ? {
            tripped: project.restart_breaker.tripped,
            service: project.restart_breaker.service,
            reason: project.restart_breaker.reason,
            at: project.restart_breaker.at,
          }
        : null,
    },
    queue: null,
    orders: null,
    watcher: null,
    lastActivity:
      Math.max(data.health?.checked_at ?? 0, events.at(-1)?.ts ?? 0) || null,
  }

  const context: ShellContext = {
    view,
    toast,
    legacy: null,
    managed: data,
    actions: {
      investigate: () => projectApi.investigate(id),
      approve: (approvalId, decision) =>
        projectApi.approve(id, approvalId, decision),
      check: () => projectApi.check(id),
      setMode: null,
      refresh,
    },
  }

  return (
    <ProjectChrome view={view} message={message}>
      <Outlet context={context} />
    </ProjectChrome>
  )
}
