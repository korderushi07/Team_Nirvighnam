/** Reusable building blocks for the product pages (metric cards, panels, tables, states). */
import type { PropsWithChildren, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { formatRelative } from '../lib/format'
import type { IncidentStatus } from '../types/api'
import { INCIDENT_LABEL, type Tone } from './incident'
import { SEVERITY_TONE, type ServiceHealth, type Severity } from './model'
import { Dot, Icon, Spinner, useNow } from './ui'

export function SectionHead({
  title,
  desc,
  actions,
}: {
  title: ReactNode
  desc?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="section-head">
      <div className="section-head-l">
        <h2>{title}</h2>
        {desc ? <p className="dim">{desc}</p> : null}
      </div>
      {actions ? <div className="section-head-r">{actions}</div> : null}
    </div>
  )
}

export function Metric({
  label,
  value,
  sub,
  tone = '',
  icon,
  to,
  children,
}: PropsWithChildren<{
  label: string
  value: ReactNode
  sub?: ReactNode
  tone?: Tone
  icon?: ReactNode
  to?: string
}>) {
  const body = (
    <>
      <div className="metric-top">
        <span className="metric-label">
          {icon ? <span className="metric-icon">{icon}</span> : null}
          {label}
        </span>
      </div>
      <div className={`metric-value ${tone}`}>{value}</div>
      {sub ? <div className="metric-sub">{sub}</div> : null}
      {children}
    </>
  )
  return to ? (
    <Link to={to} className="metric link-card">
      {body}
    </Link>
  ) : (
    <div className="metric">{body}</div>
  )
}

export function MetricGrid({ children }: PropsWithChildren) {
  return <div className="metric-grid">{children}</div>
}

export function Panel({
  title,
  icon,
  actions,
  children,
  flush = false,
  className = '',
  foot,
}: PropsWithChildren<{
  title?: ReactNode
  icon?: ReactNode
  actions?: ReactNode
  flush?: boolean
  className?: string
  foot?: ReactNode
}>) {
  return (
    <section className={`panel ${className}`}>
      {title ? (
        <header className="panel-h">
          {icon ? <span className="panel-icon">{icon}</span> : null}
          <h3>{title}</h3>
          <span className="grow" />
          {actions}
        </header>
      ) : null}
      <div className={flush ? 'panel-flush' : 'panel-b'}>{children}</div>
      {foot ? <footer className="panel-f">{foot}</footer> : null}
    </section>
  )
}

export function EmptyState({
  icon,
  title,
  children,
  action,
  compact = false,
}: PropsWithChildren<{
  icon?: ReactNode
  title: string
  action?: ReactNode
  compact?: boolean
}>) {
  return (
    <div className={`empty ${compact ? 'compact' : ''}`}>
      <span className="empty-ic">{icon ?? <Icon.Check size={18} />}</span>
      <b>{title}</b>
      {children ? <p className="dim">{children}</p> : null}
      {action}
    </div>
  )
}

/** For data the backend does not provide: says so plainly instead of drawing a placeholder chart. */
export function Unavailable({
  title,
  children,
  icon,
}: PropsWithChildren<{ title: string; icon?: ReactNode }>) {
  return (
    <div className="unavail">
      <div className="unavail-h">
        {icon ?? <Icon.Lock size={15} />}
        <b>{title}</b>
        <span className="tag">Not available</span>
      </div>
      <p className="dim">{children}</p>
    </div>
  )
}

export function ErrorState({
  title = 'Could not load data',
  message,
  retry,
}: {
  title?: string
  message: string
  retry?: () => void
}) {
  return (
    <div className="callout bad" role="alert">
      <div className="callout-h">
        <Icon.Alert size={15} /> {title}
      </div>
      <p className="dim">{message}</p>
      {retry ? (
        <div>
          <button className="btn sm" onClick={retry}>
            <Icon.Refresh size={14} /> Retry
          </button>
        </div>
      ) : null}
    </div>
  )
}

export function LoadingState({ label = 'Loading…', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="loading" role="status" aria-label={label}>
      <div className="loading-h">
        <Spinner /> <span className="dim">{label}</span>
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div className="skel" key={i} style={{ width: `${92 - i * 14}%` }} />
      ))}
    </div>
  )
}

export function Pill({ tone = '', live = false, children }: PropsWithChildren<{ tone?: Tone; live?: boolean }>) {
  return (
    <span className={`pill-s ${tone}`}>
      <Dot tone={tone} live={live} />
      {children}
    </span>
  )
}

export const HEALTH_LABEL: Record<ServiceHealth, [Tone, string]> = {
  healthy: ['ok', 'Healthy'],
  degraded: ['warn', 'Degraded'],
  down: ['bad', 'Down'],
  unknown: ['', 'Unknown'],
}

export function HealthPill({ health }: { health: ServiceHealth }) {
  const [tone, label] = HEALTH_LABEL[health]
  return <Pill tone={tone}>{label}</Pill>
}

export function StatusPill({ status }: { status: IncidentStatus }) {
  const [tone, label] = INCIDENT_LABEL[status]
  return (
    <Pill tone={tone} live={status === 'investigating'}>
      {label}
    </Pill>
  )
}

export function SeverityTag({ severity }: { severity: Severity }) {
  return (
    <span className={`sev ${SEVERITY_TONE[severity]}`} title="Derived from status and impact">
      <i aria-hidden="true" />
      {severity}
    </span>
  )
}

export function Ago({ ts, fallback = '–' }: { ts: number | null | undefined; fallback?: string }) {
  useNow(15000)
  if (!ts) return <span className="dim">{fallback}</span>
  return (
    <time className="dim" dateTime={new Date(ts * 1000).toISOString()} title={new Date(ts * 1000).toLocaleString()}>
      {formatRelative(ts)}
    </time>
  )
}

export type TabItem<T extends string> = { id: T; label: string; count?: number }

export function TabBar<T extends string>({
  items,
  value,
  onChange,
  label,
}: {
  items: Array<TabItem<T>>
  value: T
  onChange: (id: T) => void
  label: string
}) {
  return (
    <div className="tabbar" role="tablist" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.id}
          role="tab"
          aria-selected={value === item.id}
          className={value === item.id ? 'on' : ''}
          onClick={() => onChange(item.id)}
        >
          {item.label}
          {item.count != null ? <span className="count">{item.count}</span> : null}
        </button>
      ))}
    </div>
  )
}

export function SearchInput({
  value,
  onChange,
  placeholder,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
}) {
  return (
    <label className="search">
      <Icon.Search size={15} />
      <input
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      {value ? (
        <button className="search-x" aria-label="Clear search" onClick={() => onChange('')}>
          <Icon.Cross size={13} />
        </button>
      ) : null}
    </label>
  )
}

export type Column<Row> = {
  key: string
  header: ReactNode
  render: (row: Row) => ReactNode
  width?: string
  align?: 'left' | 'right'
  hideSm?: boolean
}

export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  onRowClick,
  empty,
  selected,
}: {
  columns: Array<Column<Row>>
  rows: Row[]
  rowKey: (row: Row) => string
  onRowClick?: (row: Row) => void
  empty?: ReactNode
  selected?: string | null
}) {
  if (!rows.length && empty) return <>{empty}</>
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                style={{ width: c.width, textAlign: c.align }}
                className={c.hideSm ? 'hide-sm' : ''}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const key = rowKey(row)
            return (
              <tr
                key={key}
                className={`${onRowClick ? 'clickable' : ''} ${selected === key ? 'sel' : ''}`}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                onKeyDown={
                  onRowClick
                    ? (event) => {
                        if (event.key === 'Enter') onRowClick(row)
                      }
                    : undefined
                }
                tabIndex={onRowClick ? 0 : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} style={{ textAlign: c.align }} className={c.hideSm ? 'hide-sm' : ''}>
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function KV({ label, children }: PropsWithChildren<{ label: string }>) {
  return (
    <div className="kv-row">
      <span className="dim">{label}</span>
      <span className="kv-v">{children}</span>
    </div>
  )
}
