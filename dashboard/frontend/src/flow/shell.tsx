/** Global application shell: grouped sidebar, top navbar (workspace switcher, breadcrumbs, search, notifications, profile). */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PropsWithChildren, ReactNode } from 'react'
import {
  Link,
  NavLink,
  useLocation,
  useMatch,
  useNavigate,
} from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { useAuth } from '../auth/context'
import { Dot, Icon, Logo, ThemeToggle } from './ui'
import { useWorkspace, type Notice } from './workspace'

export type Crumb = { label: string; to?: string }
export type ProjectNav = {
  id: string
  name: string
  activeIncidents?: number
  pendingApprovals?: number
}

const SIDEBAR_KEY = 'nv.sidebar.collapsed'

function useDismiss<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) close()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close])
  return ref
}

/* ------------------------------------------------------------------ project navigation */

export const PROJECT_PAGES: Array<{
  group: string
  items: Array<{
    path: string
    label: string
    icon: ReactNode
    badge?: 'incidents' | 'approvals'
  }>
}> = [
  {
    group: 'Project',
    items: [
      { path: '', label: 'Overview', icon: <Icon.Home size={16} /> },
      {
        path: 'monitoring',
        label: 'Monitoring',
        icon: <Icon.Pulse size={16} />,
      },
      {
        path: 'incidents',
        label: 'Incidents',
        icon: <Icon.Alert size={16} />,
        badge: 'incidents',
      },
      {
        path: 'healer',
        label: 'Self-healing',
        icon: <Icon.Spark size={16} />,
        badge: 'approvals',
      },
      {
        path: 'activity',
        label: 'Activity log',
        icon: <Icon.Timeline size={16} />,
      },
    ],
  },
  {
    group: 'Insights',
    items: [
      {
        path: 'infrastructure',
        label: 'Infrastructure map',
        icon: <Icon.Network size={16} />,
      },
      { path: 'analytics', label: 'Analytics', icon: <Icon.Chart size={16} /> },
    ],
  },
  {
    group: 'Configuration',
    items: [
      { path: 'settings', label: 'Settings', icon: <Icon.Gear size={16} /> },
    ],
  },
]

/** The selected-item background, shared between links so it slides on navigation. */
function ActiveMark() {
  return (
    <motion.span
      layoutId="nv-side-active"
      className="side-active"
      transition={{ type: 'tween', duration: 0.18, ease: 'easeOut' }}
    />
  )
}

function Sidebar({
  project,
  collapsed,
  onCollapse,
  onNavigate,
}: {
  project: ProjectNav | null
  collapsed: boolean
  onCollapse: () => void
  onNavigate: () => void
}) {
  return (
    <aside className="side" aria-label="Main navigation">
      <div className="side-top">
        <Logo to="/projects" />
      </div>
      <nav className="side-nav">
        <div className="side-group">
          <span className="side-label">Workspace</span>
          <NavLink
            to="/projects"
            end
            className="side-link"
            onClick={onNavigate}
            title="Projects"
          >
            {({ isActive }) => (
              <>
                {isActive ? <ActiveMark /> : null}
                <Icon.Folder size={16} />
                <span className="side-text">Projects</span>
              </>
            )}
          </NavLink>
          <NavLink
            to="/new"
            className="side-link"
            onClick={onNavigate}
            title="New project"
          >
            {({ isActive }) => (
              <>
                {isActive ? <ActiveMark /> : null}
                <Icon.Plus size={16} />
                <span className="side-text">New project</span>
              </>
            )}
          </NavLink>
        </div>
        {project ? (
          <Link
            to={`/p/${project.id}`}
            className="side-proj"
            onClick={onNavigate}
            title={project.name}
          >
            <span className="project-icon sm" aria-hidden="true">
              {project.name.charAt(0).toUpperCase()}
            </span>
            <span className="side-text trunc">{project.name}</span>
          </Link>
        ) : null}
        {project
          ? PROJECT_PAGES.map((group) => (
              <div className="side-group" key={group.group}>
                <span className="side-label">{group.group}</span>
                {group.items.map((item) => {
                  const count =
                    item.badge === 'incidents'
                      ? project.activeIncidents
                      : item.badge === 'approvals'
                        ? project.pendingApprovals
                        : 0
                  return (
                    <NavLink
                      key={item.path}
                      to={
                        item.path
                          ? `/p/${project.id}/${item.path}`
                          : `/p/${project.id}`
                      }
                      end={!item.path}
                      className="side-link"
                      onClick={onNavigate}
                      title={item.label}
                    >
                      {({ isActive }) => (
                        <>
                          {isActive ? <ActiveMark /> : null}
                          {item.icon}
                          <span className="side-text">{item.label}</span>
                          {count ? (
                            <span className="side-badge">{count}</span>
                          ) : null}
                        </>
                      )}
                    </NavLink>
                  )
                })}
              </div>
            ))
          : null}
      </nav>
      <div className="side-foot">
        <ThemeToggle />
        <button
          className="icon-btn collapse-btn"
          onClick={onCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <Icon.Panel />
        </button>
      </div>
    </aside>
  )
}

/* ------------------------------------------------------------------ workspace switcher */

function WorkspaceSwitcher({ current }: { current: ProjectNav | null }) {
  const [open, setOpen] = useState(false)
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false))
  const { projects } = useWorkspace()
  return (
    <div className="menu-wrap" ref={ref}>
      <button
        className="ws-btn"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <span className="ws-mark" aria-hidden="true">
          N
        </span>
        <span className="ws-name hide-sm">Local workspace</span>
        <Icon.ChevronDown size={14} />
      </button>
      {open ? (
        <div className="menu ws-menu" role="menu">
          <div className="menu-id">Local workspace · single agent</div>
          {projects.map((p) => (
            <Link
              key={p.id}
              to={p.setupDone ? `/p/${p.id}` : `/p/${p.id}/setup`}
              role="menuitem"
              className={current?.id === p.id ? 'cur' : ''}
              onClick={() => setOpen(false)}
            >
              <Dot tone={p.tone} />
              <span className="trunc">{p.name}</span>
              {current?.id === p.id ? <Icon.Check size={14} /> : null}
            </Link>
          ))}
          <div className="menu-sep" />
          <Link to="/projects" role="menuitem" onClick={() => setOpen(false)}>
            <Icon.Folder size={14} /> All projects
          </Link>
          <Link to="/new" role="menuitem" onClick={() => setOpen(false)}>
            <Icon.Plus size={14} /> New project
          </Link>
        </div>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ search (⌘K) */

type SearchItem = {
  id: string
  group: string
  label: string
  hint?: string
  to: string
}

function CommandPalette({
  onClose,
  project,
}: {
  onClose: () => void
  project: ProjectNav | null
}) {
  const navigate = useNavigate()
  const { projects } = useWorkspace()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)

  const items = useMemo<SearchItem[]>(() => {
    const list: SearchItem[] = []
    if (project) {
      for (const group of PROJECT_PAGES)
        for (const item of group.items)
          list.push({
            id: `page-${item.path}`,
            group: project.name,
            label: item.label,
            to: item.path
              ? `/p/${project.id}/${item.path}`
              : `/p/${project.id}`,
          })
    }
    for (const p of projects)
      list.push({
        id: `project-${p.id}`,
        group: 'Projects',
        label: p.name,
        hint: p.status,
        to: p.setupDone ? `/p/${p.id}` : `/p/${p.id}/setup`,
      })
    list.push({
      id: 'all',
      group: 'Navigation',
      label: 'All projects',
      to: '/projects',
    })
    list.push({
      id: 'new',
      group: 'Actions',
      label: 'Create a new project',
      to: '/new',
    })
    list.push({
      id: 'home',
      group: 'Navigation',
      label: 'Product home page',
      to: '/',
    })
    const q = query.trim().toLowerCase()
    return q
      ? list.filter((i) =>
          `${i.label} ${i.group} ${i.hint ?? ''}`.toLowerCase().includes(q),
        )
      : list
  }, [projects, project, query])

  const go = (item: SearchItem | undefined) => {
    if (!item) return
    onClose()
    navigate(item.to)
  }

  let lastGroup = ''
  return (
    <motion.div
      className="palette-back"
      onMouseDown={onClose}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
    >
      <motion.div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        onMouseDown={(event) => event.stopPropagation()}
        initial={{ opacity: 0, scale: 0.98, y: -6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.98, y: -6 }}
        transition={{ duration: 0.16, ease: 'easeOut' }}
      >
        <div className="palette-in">
          <Icon.Search size={16} />
          <input
            autoFocus
            placeholder="Search projects and pages…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setIndex(0)
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setIndex((i) => Math.min(items.length - 1, i + 1))
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                setIndex((i) => Math.max(0, i - 1))
              } else if (event.key === 'Enter') go(items[index])
              else if (event.key === 'Escape') onClose()
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette-list" role="listbox">
          {items.length === 0 ? (
            <div className="palette-empty dim">No matches for “{query}”</div>
          ) : null}
          {items.map((item, i) => {
            const header = item.group !== lastGroup ? item.group : null
            lastGroup = item.group
            return (
              <div key={item.id}>
                {header ? <div className="palette-group">{header}</div> : null}
                <button
                  role="option"
                  aria-selected={i === index}
                  className={`palette-item ${i === index ? 'on' : ''}`}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => go(item)}
                >
                  <span>{item.label}</span>
                  {item.hint ? <span className="dim">{item.hint}</span> : null}
                  <Icon.ChevronRight size={14} />
                </button>
              </div>
            )
          })}
        </div>
      </motion.div>
    </motion.div>
  )
}

/* ------------------------------------------------------------------ notifications */

function Notifications() {
  const [open, setOpen] = useState(false)
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false))
  const { notices } = useWorkspace()
  const urgent = notices.filter((n) => n.tone === 'bad').length
  return (
    <div className="menu-wrap" ref={ref}>
      <button
        className="icon-btn bell"
        onClick={() => setOpen(!open)}
        aria-label={`Notifications${notices.length ? ` (${notices.length})` : ''}`}
        aria-expanded={open}
      >
        <Icon.Bell />
        {notices.length ? (
          <span className={`bell-n ${urgent ? 'bad' : 'warn'}`}>
            {notices.length}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="menu notif-menu" role="menu">
          <div className="menu-id">Notifications · live from the agent</div>
          {notices.length === 0 ? (
            <div className="notif-empty dim">
              <Icon.Check size={16} /> Nothing needs your attention.
            </div>
          ) : (
            notices.map((n: Notice) => (
              <Link
                key={n.id}
                to={n.to}
                role="menuitem"
                className="notif"
                onClick={() => setOpen(false)}
              >
                <Dot tone={n.tone} live={n.tone === 'warn'} />
                <span className="notif-t">
                  <b>{n.title}</b>
                  <span className="dim trunc">{n.sub}</span>
                </span>
              </Link>
            ))
          )}
        </div>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ profile */

function UserMenu() {
  const auth = useAuth()
  const [open, setOpen] = useState(false)
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false))
  const initial = (auth.email ?? '?').charAt(0).toUpperCase()
  return (
    <div className="menu-wrap" ref={ref}>
      <button
        className="avatar"
        onClick={() => setOpen(!open)}
        aria-label="Account menu"
        aria-expanded={open}
      >
        {initial}
      </button>
      {open ? (
        <div className="menu" role="menu">
          <div className="menu-id">{auth.email}</div>
          <Link to="/projects" role="menuitem" onClick={() => setOpen(false)}>
            All projects
          </Link>
          <Link to="/" role="menuitem" onClick={() => setOpen(false)}>
            Product home
          </Link>
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false)
              void auth.logout()
            }}
          >
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ frame */

function readCollapsed() {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === '1'
  } catch {
    return false
  }
}

export function Frame({
  crumbs = [],
  project = null,
  children,
  className = '',
}: PropsWithChildren<{
  crumbs?: Crumb[]
  project?: ProjectNav | null
  tabs?: ReactNode
  className?: string
}>) {
  const match = useMatch('/p/:id/*')
  const location = useLocation()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [searching, setSearching] = useState(false)
  const nav: ProjectNav | null =
    project ??
    (match?.params.id
      ? { id: match.params.id, name: crumbs[1]?.label ?? match.params.id }
      : null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearching(true)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [location.pathname])

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      try {
        localStorage.setItem(SIDEBAR_KEY, value ? '0' : '1')
      } catch {
        /* ignore */
      }
      return !value
    })
  }

  return (
    <div
      className={`app ${className} ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'nav-open' : ''}`}
    >
      <Sidebar
        project={nav}
        collapsed={collapsed}
        onCollapse={toggleCollapsed}
        onNavigate={() => setMobileOpen(false)}
      />
      {mobileOpen ? (
        <div className="side-scrim" onClick={() => setMobileOpen(false)} />
      ) : null}
      <div className="app-main">
        <header className="top">
          <button
            className="icon-btn burger"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation"
          >
            <Icon.Menu />
          </button>
          <WorkspaceSwitcher current={nav} />
          <nav className="crumbs" aria-label="Breadcrumb">
            {crumbs.map((crumb, i) => (
              <span
                className={`crumb ${i < crumbs.length - 1 ? 'hide-sm' : ''}`}
                key={`${crumb.label}-${i}`}
              >
                <span className="slash">/</span>
                {crumb.to && i < crumbs.length - 1 ? (
                  <Link to={crumb.to}>{crumb.label}</Link>
                ) : (
                  <b aria-current="page">{crumb.label}</b>
                )}
              </span>
            ))}
          </nav>
          <span className="grow" />
          <button
            className="search-btn"
            onClick={() => setSearching(true)}
            aria-label="Search (Ctrl+K)"
          >
            <Icon.Search size={15} />
            <span className="hide-sm">Search…</span>
            <kbd className="hide-sm">Ctrl K</kbd>
          </button>
          <Notifications />
          <UserMenu />
        </header>
        <main className="content">
          {match ? (
            children
          ) : (
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
            >
              {children}
            </motion.div>
          )}
        </main>
      </div>
      <AnimatePresence>
        {searching ? (
          <CommandPalette
            key="palette"
            project={nav}
            onClose={() => setSearching(false)}
          />
        ) : null}
      </AnimatePresence>
    </div>
  )
}
