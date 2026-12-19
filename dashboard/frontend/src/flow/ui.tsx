import { useEffect, useRef, useState } from 'react'
import type { PropsWithChildren, ReactNode } from 'react'
import { Link, Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '../auth/context'
import './flow.css'
import { useTheme } from './store'
import type { Tone } from './incident'

/* ------------------------------------------------------------------ icons */

type IconProps = { size?: number }

function Svg({ size = 16, children }: PropsWithChildren<IconProps>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export const Icon = {
  Arrow: (p: IconProps) => (
    <Svg {...p}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </Svg>
  ),
  Plus: (p: IconProps) => (
    <Svg {...p}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  ),
  Check: (p: IconProps) => (
    <Svg {...p}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Svg>
  ),
  Cross: (p: IconProps) => (
    <Svg {...p}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  ),
  External: (p: IconProps) => (
    <Svg {...p}>
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </Svg>
  ),
  Sun: (p: IconProps) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </Svg>
  ),
  Moon: (p: IconProps) => (
    <Svg {...p}>
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
    </Svg>
  ),
  Radar: (p: IconProps) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4.5" />
      <path d="M12 12l6-6" />
    </Svg>
  ),
  Shield: (p: IconProps) => (
    <Svg {...p}>
      <path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6l8-3z" />
      <path d="M9 12l2 2 4-4" />
    </Svg>
  ),
  Proof: (p: IconProps) => (
    <Svg {...p}>
      <path d="M4 12.5l4 4L20 5" />
      <path d="M4 20h16" />
    </Svg>
  ),
  Github: (p: IconProps) => (
    <Svg {...p}>
      <path d="M9 19c-4 1.2-4-2-6-2.500M15 22v-3.500a3 3 0 0 0-.8-2.300c2.800-.3 5.800-1.400 5.800-6.200a4.800 4.800 0 0 0-1.300-3.300 4.500 4.500 0 0 0-.1-3.300s-1.100-.3-3.500 1.300a12 12 0 0 0-6.200 0C6.500 2.800 5.400 3.100 5.400 3.100a4.500 4.500 0 0 0-.1 3.300A4.800 4.800 0 0 0 4 9.700c0 4.800 3 5.900 5.800 6.200a3 3 0 0 0-.8 2.300V22" />
    </Svg>
  ),
}

export function Spinner() {
  return <span className="spin" role="status" aria-label="Loading" />
}

export function Dot({ tone = '', live = false }: { tone?: Tone; live?: boolean }) {
  return <span className={`dot ${tone} ${live ? 'live' : ''}`} aria-hidden="true" />
}

export function Badge({
  tone = '',
  children,
}: PropsWithChildren<{ tone?: Tone }>) {
  return <span className={`badge ${tone}`}>{children}</span>
}

/* ------------------------------------------------------------------ brand + chrome */

export function Logo({ to = '/' }: { to?: string }) {
  return (
    <Link to={to} className="nv-logo">
      <span className="logo-mark" aria-hidden="true">
        <i />
      </span>
      Nirvighnam
    </Link>
  )
}

export function ThemeToggle() {
  const [theme, toggle] = useTheme()
  return (
    <button
      className="icon-btn"
      onClick={toggle}
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
    >
      {theme === 'dark' ? <Icon.Sun /> : <Icon.Moon />}
    </button>
  )
}

function UserMenu() {
  const auth = useAuth()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const initial = (auth.email ?? '?').charAt(0).toUpperCase()
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="avatar" onClick={() => setOpen(!open)} aria-label="Account menu">
        {initial}
      </button>
      {open ? (
        <div className="menu" role="menu">
          <div className="menu-id">{auth.email}</div>
          <Link to="/projects" role="menuitem" onClick={() => setOpen(false)}>
            All projects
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

export type Crumb = { label: string; to?: string }

export function Frame({
  crumbs = [],
  tabs,
  children,
}: PropsWithChildren<{ crumbs?: Crumb[]; tabs?: ReactNode }>) {
  return (
    <div className="frame">
      <header className="bar">
        <div className="wrap bar-in">
          <Logo to="/projects" />
          {crumbs.map((crumb) => (
            <span className="crumb" key={crumb.label}>
              <span className="slash">/</span>
              {crumb.to ? <Link to={crumb.to}>{crumb.label}</Link> : <b>{crumb.label}</b>}
            </span>
          ))}
          <span className="grow" />
          <ThemeToggle />
          <UserMenu />
        </div>
        {tabs ? <div className="wrap tabs-row">{tabs}</div> : null}
      </header>
      <div className="wrap nv-page">{children}</div>
    </div>
  )
}

/* ------------------------------------------------------------------ routing helpers */

export function NvRoot() {
  const [theme] = useTheme()
  return (
    <div className="nv" data-theme={theme}>
      <Outlet />
    </div>
  )
}

export function RequireAuth() {
  const auth = useAuth()
  if (!auth.isAuthenticated) return <Navigate to="/login" replace />
  return <Outlet />
}

/* ------------------------------------------------------------------ small hooks */

export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}

export function Reveal({
  children,
  delay = 0,
  className = '',
}: PropsWithChildren<{ delay?: number; className?: string }>) {
  const ref = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShown(true)
          observer.disconnect()
        }
      },
      { threshold: 0.15 },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return (
    <div
      ref={ref}
      className={`reveal ${shown ? 'in' : ''} ${className}`}
      style={{ transitionDelay: `${delay}ms` }}
    >
      {children}
    </div>
  )
}
