import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { projectApi } from '../lib/api'
import { useAgentState } from '../hooks/useAgent'
import type { ManagedProjectSummary } from '../types/api'
import { useServiceLinks } from './config'
import { healthOf } from './incident'
import { useProjects } from './store'
import { Badge, Dot, Frame, Icon } from './ui'

function host(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

export function Projects() {
  const cachedProjects = useProjects().filter(
    (project) => !project.backendManaged,
  )
  const managed = useQuery({
    queryKey: ['managed-projects'],
    queryFn: projectApi.list,
    refetchInterval: 10000,
  })
  const state = useAgentState()
  const links = useServiceLinks()
  const health = healthOf(state.data)
  const offline = state.isError
  const projects = [
    ...cachedProjects.map((project) => ({
      project,
      backend: null as ManagedProjectSummary | null,
    })),
    ...(managed.data ?? [])
      .filter((project) => project.project_type !== 'ticketnest_legacy')
      .map((project) => ({
        project: {
          id: project.project_id,
          name: project.project_name,
          url: 'http://localhost:3000',
          mode: project.mode,
          setupDone:
            project.monitoring_status === 'monitoring' ||
            project.monitoring_status === 'degraded',
          created: project.created_at * 1000,
          backendManaged: true,
        },
        backend: project,
      })),
  ]

  return (
    <Frame crumbs={[{ label: 'Projects' }]}>
      <div className="page-head">
        <h1>Projects</h1>
        <Link to="/new" className="btn primary">
          <Icon.Plus /> New project
        </Link>
      </div>

      {managed.isError ? (
        <div className="callout bad" role="alert">
          Backend project registry is unavailable: {managed.error.message}
        </div>
      ) : null}
      {managed.isLoading ? (
        <div className="card pad">Loading registered projects…</div>
      ) : null}
      <div className="cards">
        {projects.map(({ project, backend }) => {
          const target = project.setupDone
            ? `/p/${project.id}`
            : `/p/${project.id}/setup`
          return (
            <Link to={target} className="project-card" key={project.id}>
              <div className="project-top">
                <span className="project-icon">
                  {project.name.charAt(0).toUpperCase()}
                </span>
                <div className="project-meta">
                  <b>{project.name}</b>
                  <span className="dim">
                    {host(project.url || links.shop_url)}
                  </span>
                </div>
              </div>
              <div className="project-foot">
                {backend?.breaker_tripped ? (
                  <Badge tone="bad">Restarts paused</Badge>
                ) : backend ? (
                  <Badge
                    tone={
                      backend.monitoring_status === 'monitoring'
                        ? 'ok'
                        : backend.connection_status === 'connected'
                          ? 'warn'
                          : 'bad'
                    }
                  >
                    {backend.monitoring_status === 'monitoring'
                      ? 'Monitoring'
                      : backend.connection_status === 'connected'
                        ? 'Setup required'
                        : backend.connection_status}
                  </Badge>
                ) : !project.setupDone ? (
                  <Badge tone="warn">Setup required</Badge>
                ) : offline ? (
                  <Badge tone="bad">Agent offline</Badge>
                ) : (
                  <Badge tone={health.tone}>
                    <Dot tone={health.tone} live={health.tone === 'warn'} />
                    {health.label}
                  </Badge>
                )}
                <span className="dim go">
                  {project.setupDone ? 'Open' : 'Continue'}{' '}
                  <Icon.Arrow size={14} />
                </span>
              </div>
            </Link>
          )
        })}
        <Link to="/new" className="project-card add">
          <Icon.Plus size={20} />
          <span>New project</span>
        </Link>
      </div>
    </Frame>
  )
}
