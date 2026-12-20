import { useEffect, useRef, useState } from 'react'
import type { PropsWithChildren } from 'react'
import { Link, Navigate, Outlet } from 'react-router-dom'
import {
  Activity,
  ArrowRight,
  Bell,
  Box,
  ChartColumn,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  FolderClosed,
  HeartPulse,
  LayoutDashboard,
  LayoutGrid,
  List,
  Lock,
  Menu,
  Moon,
  Network,
  PanelLeft,
  Plus,
  Radar,
  RefreshCw,
  ScrollText,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sun,
  Trash2,
  TriangleAlert,
  X,
  type LucideIcon,
} from 'lucide-react'
import { MotionConfig } from 'framer-motion'
import { useAuth } from '../auth/context'
import './tokens.css'
import './flow.css'
import './app.css'
import { useTheme } from './store'
import type { Tone } from './incident'

/* ------------------------------------------------------------------ icons */

/*
 * Lucide icons behind a stable Icon.X API, so call sites never import lucide directly.
 * Monochrome, stroke 1.75, 16px default (compact navigation).
 */
type IconProps = { size?: number }

const STROKE = 1.75

function lucide(Component: LucideIcon) {
  return function NvIcon({ size = 16 }: IconProps) {
    return <Component size={size} strokeWidth={STROKE} aria-hidden="true" />
  }
}

function GithubMark({ size = 16 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 19c-4 1.2-4-2-6-2.5M15 22v-3.5a3 3 0 0 0-.8-2.3c2.8-.3 5.8-1.4 5.8-6.2a4.8 4.8 0 0 0-1.3-3.3 4.5 4.5 0 0 0-.1-3.3s-1.1-.3-3.5 1.3a12 12 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.5 4.5 0 0 0-.1 3.3A4.8 4.8 0 0 0 4 9.7c0 4.8 3 5.9 5.8 6.2a3 3 0 0 0-.8 2.3V22" />
    </svg>
  )
}

export const Icon = {
  Arrow: lucide(ArrowRight),
  Plus: lucide(Plus),
  Check: lucide(Check),
  Cross: lucide(X),
  External: lucide(ExternalLink),
  Sun: lucide(Sun),
  Moon: lucide(Moon),
  Radar: lucide(Radar),
  Shield: lucide(ShieldCheck),
  Proof: lucide(CheckCheck),
  Github: GithubMark,
  Search: lucide(Search),
  Bell: lucide(Bell),
  Menu: lucide(Menu),
  ChevronDown: lucide(ChevronDown),
  ChevronRight: lucide(ChevronRight),
  Home: lucide(LayoutDashboard),
  Folder: lucide(FolderClosed),
  Grid: lucide(LayoutGrid),
  List: lucide(List),
  Pulse: lucide(Activity),
  Alert: lucide(TriangleAlert),
  Timeline: lucide(ScrollText),
  Spark: lucide(HeartPulse),
  Network: lucide(Network),
  Chart: lucide(ChartColumn),
  Gear: lucide(Settings),
  Server: lucide(Server),
  Clock: lucide(Clock),
  Lock: lucide(Lock),
  Box: lucide(Box),
  Refresh: lucide(RefreshCw),
  Panel: lucide(PanelLeft),
  Doc: lucide(FileText),
  Trash: lucide(Trash2),
}

export function Spinner() {
  return <span className="spin" role="status" aria-label="Loading" />
}

export function Dot({
  tone = '',
  live = false,
}: {
  tone?: Tone
  live?: boolean
}) {
  return (
    <span className={`dot ${tone} ${live ? 'live' : ''}`} aria-hidden="true" />
  )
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
      <img
        className="nv-logo-image"
        src="/nirvighnam-mark.png"
        alt=""
        aria-hidden="true"
      />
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
      aria-label={
        theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
      }
    >
      {theme === 'dark' ? <Icon.Sun /> : <Icon.Moon />}
    </button>
  )
}

/* ------------------------------------------------------------------ routing helpers */

export function NvRoot() {
  const [theme] = useTheme()
  return (
    <MotionConfig reducedMotion="user">
      <div className="nv" data-theme={theme}>
        <Outlet />
      </div>
    </MotionConfig>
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
