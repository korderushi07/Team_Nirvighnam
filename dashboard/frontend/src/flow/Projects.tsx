import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Ago, EmptyState, ErrorState, LoadingState, Pill, SearchInput, TabBar } from './kit'
import { Frame } from './shell'
import { Icon } from './ui'
import { confirmRemoveProject, useRemoveProject, useWorkspace, type WorkspaceProject } from './workspace'

type Filter = 'all' | 'healthy' | 'attention' | 'setup'
const VIEW_KEY = 'nv.projects.view'

function needsAttention(p: WorkspaceProject) {
  return p.setupDone && (p.tone === 'bad' || p.tone === 'warn' || p.pendingApprovals > 0)
}

function target(p: WorkspaceProject) {
  return p.setupDone ? `/p/${p.id}` : `/p/${p.id}/setup`
}

function hostOf(url: string) {
  try {
    return new URL(url).host
  } catch {
    return url || 'no URL'
  }
}

function RemoveButton({ p }: { p: WorkspaceProject }) {
  const remove = useRemoveProject()
  const onClick = () => {
    if (!confirmRemoveProject(p.name, p.kind)) return
    remove.mutate(
      { id: p.id, kind: p.kind },
      {
        onError: (err) =>
          window.alert(`Could not remove ${p.name}: ${err instanceof Error ? err.message : 'unknown error'}`),
      },
    )
  }
  return (
    <button
      type="button"
      className="premove"
      onClick={onClick}
      disabled={remove.isPending}
      aria-label={`Remove ${p.name}`}
      title={remove.isPending ? 'Removing…' : 'Remove project'}
    >
      <Icon.Trash size={14} />
    </button>
  )
}

function ProjectCard({ p }: { p: WorkspaceProject }) {
  return (
    <div className="pcard-wrap">
      <Link to={target(p)} className="pcard">
        <div className="pcard-top">
          <span className="project-icon">{p.name.charAt(0).toUpperCase()}</span>
          <div className="pcard-id">
            <b className="trunc">{p.name}</b>
            <span className="mono dim trunc">{hostOf(p.url)}</span>
          </div>
          <Pill tone={p.tone} live={p.tone === 'warn' && p.setupDone}>
            {p.status}
          </Pill>
        </div>
        <div className="pcard-stats">
          <div>
            <span className="dim">Services</span>
            <b>{p.services == null ? '–' : `${p.healthyServices}/${p.services}`}</b>
          </div>
          <div>
            <span className="dim">Active incidents</span>
            <b className={p.activeIncidents ? 'warn' : ''}>{p.activeIncidents ?? '–'}</b>
          </div>
          <div>
            <span className="dim">Mode</span>
            <b>{p.mode ?? '–'}</b>
          </div>
        </div>
        <div className="pcard-foot">
          <span className="dim">{p.environment}</span>
          <span className="grow" />
          <span className="dim small">
            {p.lastActivity ? (
              <>
                Active <Ago ts={p.lastActivity} />
              </>
            ) : p.setupDone ? (
              'No activity yet'
            ) : (
              'Continue setup →'
            )}
          </span>
        </div>
        {p.error ? <div className="pcard-err bad-t small">{p.error}</div> : null}
      </Link>
      <RemoveButton p={p} />
    </div>
  )
}

function ProjectRow({ p }: { p: WorkspaceProject }) {
  return (
    <div className="prow-wrap">
      <Link to={target(p)} className="prow">
        <span className="project-icon sm">{p.name.charAt(0).toUpperCase()}</span>
        <span className="prow-id">
          <b className="trunc">{p.name}</b>
          <span className="mono dim trunc">{hostOf(p.url)}</span>
        </span>
        <Pill tone={p.tone}>{p.status}</Pill>
        <span className="hide-sm dim">{p.environment}</span>
        <span className="mono hide-sm">{p.services == null ? '–' : `${p.healthyServices}/${p.services} svc`}</span>
        <span className={`mono ${p.activeIncidents ? 'warn' : 'dim'}`}>{p.activeIncidents ?? '–'} active</span>
        <span className="hide-sm">
          <Ago ts={p.lastActivity} fallback="–" />
        </span>
        <Icon.ChevronRight size={14} />
      </Link>
      <RemoveButton p={p} />
    </div>
  )
}

export function Projects() {
  const { projects, loading, registryError } = useWorkspace()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [layout, setLayout] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'
    } catch {
      return 'grid'
    }
  })
  const changeLayout = (next: 'grid' | 'list') => {
    setLayout(next)
    try {
      localStorage.setItem(VIEW_KEY, next)
    } catch {
      /* ignore */
    }
  }

  const healthy = projects.filter((p) => p.setupDone && p.tone === 'ok').length
  const attention = projects.filter(needsAttention).length
  const setup = projects.filter((p) => !p.setupDone).length
  const q = query.trim().toLowerCase()
  const list = projects
    .filter((p) =>
      filter === 'healthy'
        ? p.setupDone && p.tone === 'ok'
        : filter === 'attention'
          ? needsAttention(p)
          : filter === 'setup'
            ? !p.setupDone
            : true,
    )
    .filter((p) => !q || `${p.name} ${p.url} ${p.repository ?? ''} ${p.status}`.toLowerCase().includes(q))

  return (
    <Frame crumbs={[{ label: 'Projects' }]} className="projects-workspace">
      <div className="page projects-page">
        <div className="projects-heading">
          <div>
            <h1>All projects</h1>
            <p className="dim">Every service Nirvighnam watches in this workspace.</p>
          </div>
          <Link to="/new" className="btn primary">
            <Icon.Plus /> Create project
          </Link>
        </div>

        {registryError ? <ErrorState title="Project registry unavailable" message={registryError} /> : null}

        <div className="projects-toolbar">
          <SearchInput value={query} onChange={setQuery} placeholder="Search projects" />
          <span className="grow" />
          <div className="seg" role="group" aria-label="Layout">
            <button className={layout === 'grid' ? 'on' : ''} onClick={() => changeLayout('grid')} aria-label="Grid view" title="Grid view">
              <Icon.Grid size={15} />
            </button>
            <button className={layout === 'list' ? 'on' : ''} onClick={() => changeLayout('list')} aria-label="List view" title="List view">
              <Icon.List size={15} />
            </button>
          </div>
        </div>

        <section className="projects-primary" aria-label="Projects">
          <div className="projects-primary-head">
            <div className="projects-primary-title">
              <h2>Projects</h2>
              <span>{list.length}</span>
            </div>
            <TabBar
              label="Filter projects"
              value={filter}
              onChange={setFilter}
              items={[
                { id: 'all', label: 'All', count: projects.length },
                { id: 'healthy', label: 'Healthy', count: healthy },
                { id: 'attention', label: 'Attention', count: attention },
                { id: 'setup', label: 'Setup', count: setup },
              ]}
            />
          </div>

          {loading && !projects.length ? <LoadingState label="Loading projects…" /> : null}

          {list.length === 0 && !loading ? (
            <div className="panel">
              <EmptyState
                icon={<Icon.Folder size={18} />}
                title={projects.length ? 'No projects match' : 'No projects yet'}
                action={
                  projects.length ? (
                    <button className="btn sm" onClick={() => { setQuery(''); setFilter('all') }}>
                      Clear filters
                    </button>
                  ) : (
                    <Link to="/new" className="btn sm primary">
                      <Icon.Plus size={14} /> Add project
                    </Link>
                  )
                }
              >
                {projects.length ? 'Try a different filter or search.' : 'Register a Docker Compose service to start monitoring it.'}
              </EmptyState>
            </div>
          ) : layout === 'grid' ? (
            <div className="pgrid">
              {list.map((p) => (
                <ProjectCard p={p} key={p.id} />
              ))}
            </div>
          ) : (
            <div className="panel plist">
              {list.map((p) => (
                <ProjectRow p={p} key={p.id} />
              ))}
            </div>
          )}
        </section>
      </div>
    </Frame>
  )
}
