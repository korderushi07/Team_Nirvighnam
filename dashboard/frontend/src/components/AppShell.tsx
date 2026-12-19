import { useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAgentState } from '../hooks/useAgent'
import { Button, Modal, Tag, Tooltip } from './Primitives'

const groups = [
  {
    label: 'Workspace',
    links: [
      ['Faultline Dashboard', '/app'],
      ['Overview', '/overview'],
      ['Projects', '/projects'],
      ['Environments', '/environments'],
      ['Integrations', '/app/connections'],
    ],
  },
  {
    label: 'Operations',
    links: [
      ['Observability', '/observability'],
      ['Incidents', '/incidents'],
      ['AI Agent', '/app/agent'],
      ['Approvals', '/approvals'],
    ],
  },
  {
    label: 'Intelligence',
    links: [
      ['Healing History', '/healing-history'],
      ['Analytics', '/analytics'],
      ['Reports', '/reports'],
    ],
  },
  {
    label: 'Developers',
    links: [
      ['Activity Logs', '/app/audit'],
      ['API & Webhooks', '/app/api-keys'],
      ['Documentation', '/docs'],
    ],
  },
  {
    label: 'Settings',
    links: [
      ['General', '/app/settings'],
      ['Agent Policies', '/app/policies'],
      ['Notifications', '/app/notifications'],
    ],
  },
] as const

function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true">
        <img src="/nirvighnam-mark.png" alt="" />
      </span>
      <span>Self-Healing</span>
    </span>
  )
}

export function AppShell() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const state = useAgentState()

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen(true)
      }
      if (event.key === 'Escape') setPaletteOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const status = state.isError
    ? 'Offline'
    : state.data?.llm_ok === false
      ? 'LLM error'
      : 'System healthy'

  return (
    <div className="app-shell">
      <aside className={menuOpen ? 'sidebar sidebar-open' : 'sidebar'}>
        <div className="sidebar-brand">
          <Brand />
          <Button
            variant="ghost"
            className="sidebar-close"
            onClick={() => setMenuOpen(false)}
          >
            ×
          </Button>
        </div>
        <nav aria-label="Primary">
          {groups.map((group) => (
            <div className="nav-group" key={group.label}>
              <span>{group.label}</span>
              {group.links.map(([label, path]) => (
                <NavLink
                  key={path}
                  to={path}
                  onClick={() => setMenuOpen(false)}
                >
                  {label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <Tag>Current target</Tag>
          <span>TicketNest · Production</span>
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <Button
            variant="ghost"
            className="menu-button"
            onClick={() => setMenuOpen(true)}
          >
            Menu
          </Button>
          <div className="workspace-title">
            <span>TicketNest</span>
            <Tag>Production</Tag>
          </div>
          <div className="topbar-actions">
            <Tooltip label="Search pages and actions">
              <Button variant="ghost" onClick={() => setPaletteOpen(true)}>
                Search <kbd>⌘K</kbd>
              </Button>
            </Tooltip>
            <Tooltip label="Toggle theme">
              <Button
                variant="ghost"
                aria-label="Toggle theme"
                onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              >
                {theme === 'dark' ? 'Light' : 'Dark'}
              </Button>
            </Tooltip>
            <span
              className={`system-pill ${status === 'Offline' ? 'offline' : ''}`}
            >
              <i aria-hidden="true" />
              {status}
            </span>
          </div>
        </header>
        <main>
          <Outlet />
        </main>
      </div>

      <Modal
        open={paletteOpen}
        title="Command palette"
        onClose={() => setPaletteOpen(false)}
      >
        <input
          className="command-input"
          autoFocus
          placeholder="Jump to a page…"
        />
        <div className="command-list">
          {groups.flatMap((group) =>
            group.links.map(([label, path]) => (
              <NavLink
                key={path}
                to={path}
                onClick={() => setPaletteOpen(false)}
              >
                {label}
              </NavLink>
            )),
          )}
        </div>
      </Modal>
    </div>
  )
}
