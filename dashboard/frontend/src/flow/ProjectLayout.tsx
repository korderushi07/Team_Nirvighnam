import { useCallback, useState } from 'react'
import {
  NavLink,
  Navigate,
  Outlet,
  useOutletContext,
  useParams,
} from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { projectApi } from '../lib/api'
import { useAgentIncidents, useAgentState } from '../hooks/useAgent'
import { useEventStream } from '../hooks/useEventStream'
import type { AgentEvent, AgentState, IncidentSummary } from '../types/api'
import { useServiceLinks } from './config'
import { healthOf } from './incident'
import { useProject, type Project } from './store'
import { Badge, Dot, Frame, Icon } from './ui'
import { ManagedProjectLayout } from './ManagedProject'

export type ProjectContext = {
  project: Project
  state: AgentState | undefined
  offline: boolean
  events: AgentEvent[]
  resetEvents: () => void
  incidents: IncidentSummary[]
  toast: (message: string) => void
}

export function useProjectContext() {
  return useOutletContext<ProjectContext>()
}

const TABS = [
  ['', 'Overview'],
  ['incidents', 'Incidents'],
  ['activity', 'Activity'],
  ['settings', 'Settings'],
] as const

export function ProjectLayout() {
  const { id } = useParams()
  const cached = useProject(id)
  const projects = useQuery({
    queryKey: ['managed-projects'],
    queryFn: projectApi.list,
    enabled: !cached?.backendManaged,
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
        <div className="card pad">Loading project…</div>
      </Frame>
    )
  }
  return isManaged ? <ManagedProjectLayout /> : <LegacyProjectLayout />
}

function LegacyProjectLayout() {
  const { id } = useParams()
  const project = useProject(id)
  const links = useServiceLinks()
  const stateQuery = useAgentState()
  const incidentsQuery = useAgentIncidents()
  const stream = useEventStream()
  const [message, setMessage] = useState('')

  const toast = useCallback((next: string) => {
    setMessage(next)
    window.setTimeout(() => setMessage(''), 2600)
  }, [])

  if (!project) return <Navigate to="/projects" replace />
  if (!project.setupDone)
    return <Navigate to={`/p/${project.id}/setup`} replace />

  const health = healthOf(stateQuery.data)
  const offline = stateQuery.isError
  const url = project.url || links.shop_url

  const context: ProjectContext = {
    project,
    state: stateQuery.data,
    offline,
    events: stream.events,
    resetEvents: stream.reset,
    incidents: incidentsQuery.data ?? [],
    toast,
  }

  return (
    <Frame
      crumbs={[{ label: 'Projects', to: '/projects' }, { label: project.name }]}
      tabs={
        <nav className="nv-tabs" aria-label="Project">
          {TABS.map(([path, label]) => (
            <NavLink
              key={label}
              to={path ? `/p/${project.id}/${path}` : `/p/${project.id}`}
              end
            >
              {label}
            </NavLink>
          ))}
        </nav>
      }
    >
      <div className="page-head">
        <div className="title-block">
          <h1>{project.name}</h1>
          {offline ? (
            <Badge tone="bad">Agent offline</Badge>
          ) : (
            <Badge tone={health.tone}>
              <Dot tone={health.tone} live={health.tone === 'warn'} />
              {health.label}
            </Badge>
          )}
        </div>
        <a
          className="btn sm"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Visit <Icon.External size={14} />
        </a>
      </div>

      {offline ? (
        <div className="callout bad">
          <div className="callout-h">Cannot reach the agent</div>
          <p className="dim">
            Make sure the agent container is running, then this page reconnects
            by itself.
          </p>
        </div>
      ) : null}

      <Outlet context={context} />

      {message ? (
        <div className="toast" role="status">
          {message}
        </div>
      ) : null}
    </Frame>
  )
}
