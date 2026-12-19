import { useSyncExternalStore } from 'react'
import type { AgentMode } from '../types/api'

/**
 * Projects and theme live in localStorage (the backend has no project
 * endpoints yet, see BACKEND_TODO.md). Every project is monitored by the one
 * Agent API this dashboard talks to.
 */
export type Project = {
  id: string
  name: string
  url: string
  mode: AgentMode
  setupDone: boolean
  created: number
  backendManaged?: boolean
  githubRepository?: string
}

const PROJECTS_KEY = 'nv.projects.v1'
const THEME_KEY = 'nv.theme'

function defaults(): Project[] {
  return [
    {
      id: 'ticketnest',
      name: 'TicketNest',
      url: '',
      mode: 'autonomous',
      setupDone: false,
      created: 0,
    },
  ]
}

function loadProjects(): Project[] {
  try {
    const raw = localStorage.getItem(PROJECTS_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed as Project[]
    }
  } catch {
    /* fall through to defaults */
  }
  return defaults()
}

let projects = loadProjects()
const projectListeners = new Set<() => void>()

function commitProjects(next: Project[]) {
  projects = next
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(next))
  } catch {
    /* keep in memory */
  }
  projectListeners.forEach((listener) => listener())
}

function subscribeProjects(listener: () => void) {
  projectListeners.add(listener)
  return () => {
    projectListeners.delete(listener)
  }
}

export function useProjects(): Project[] {
  return useSyncExternalStore(subscribeProjects, () => projects)
}

export function useProject(id: string | undefined): Project | undefined {
  return useProjects().find((project) => project.id === id)
}

function slugify(name: string) {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function addProject(name: string, url: string): string {
  const base = slugify(name) || 'project'
  let id = base
  for (let n = 2; projects.some((project) => project.id === id); n += 1) {
    id = `${base}-${n}`
  }
  commitProjects([
    ...projects,
    {
      id,
      name: name.trim(),
      url: url.trim(),
      mode: 'autonomous',
      setupDone: false,
      created: Date.now(),
    },
  ])
  return id
}

export function rememberBackendProject(project: {
  project_id: string
  project_name: string
  github_repository: string
  mode: AgentMode
  monitoring_status: string
  created_at: number
}) {
  commitProjects([
    ...projects.filter((item) => item.id !== project.project_id),
    {
      id: project.project_id,
      name: project.project_name,
      url: 'http://localhost:3000',
      mode: project.mode,
      setupDone:
        project.monitoring_status === 'monitoring' ||
        project.monitoring_status === 'degraded',
      created: project.created_at * 1000,
      backendManaged: true,
      githubRepository: project.github_repository,
    },
  ])
}

export function updateProject(id: string, patch: Partial<Omit<Project, 'id'>>) {
  commitProjects(
    projects.map((project) =>
      project.id === id ? { ...project, ...patch } : project,
    ),
  )
}

export function removeProject(id: string) {
  commitProjects(projects.filter((project) => project.id !== id))
}

/* ------------------------------------------------------------------ theme */

export type Theme = 'dark' | 'light'

function loadTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

let theme: Theme = loadTheme()
const themeListeners = new Set<() => void>()

function subscribeTheme(listener: () => void) {
  themeListeners.add(listener)
  return () => {
    themeListeners.delete(listener)
  }
}

export function useTheme(): [Theme, () => void] {
  const current = useSyncExternalStore(subscribeTheme, () => theme)
  const toggle = () => {
    theme = theme === 'dark' ? 'light' : 'dark'
    try {
      localStorage.setItem(THEME_KEY, theme)
    } catch {
      /* ignore */
    }
    themeListeners.forEach((listener) => listener())
  }
  return [current, toggle]
}
