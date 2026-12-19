import { Link } from 'react-router-dom'
import { useAgentState } from '../hooks/useAgent'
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
  const projects = useProjects()
  const state = useAgentState()
  const links = useServiceLinks()
  const health = healthOf(state.data)
  const offline = state.isError

  return (
    <Frame crumbs={[{ label: 'Projects' }]}>
      <div className="page-head">
        <h1>Projects</h1>
        <Link to="/new" className="btn primary">
          <Icon.Plus /> New project
        </Link>
      </div>

      <div className="cards">
        {projects.map((project) => {
          const target = project.setupDone ? `/p/${project.id}` : `/p/${project.id}/setup`
          return (
            <Link to={target} className="project-card" key={project.id}>
              <div className="project-top">
                <span className="project-icon">{project.name.charAt(0).toUpperCase()}</span>
                <div className="project-meta">
                  <b>{project.name}</b>
                  <span className="dim">{host(project.url || links.shop_url)}</span>
                </div>
              </div>
              <div className="project-foot">
                {!project.setupDone ? (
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
                  {project.setupDone ? 'Open' : 'Continue'} <Icon.Arrow size={14} />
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
