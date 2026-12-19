import type { PropsWithChildren, ReactNode } from 'react'
import type { CanaryResult, ContainerStatus } from '../types/api'
import { formatTimestamp } from '../lib/format'
import { Card, StatusBadge, Tag } from './Primitives'

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string
  title: string
  description: string
  actions?: ReactNode
}) {
  return (
    <header className="page-header">
      <div>
        <Tag>{eyebrow}</Tag>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  )
}

export function MetricCard({
  label,
  value,
  detail,
  tone = 'neutral',
}: {
  label: string
  value: string | number
  detail: string
  tone?: 'neutral' | 'ok' | 'warn' | 'info'
}) {
  return (
    <Card className="metric-card">
      <span>{label}</span>
      <strong className={`metric-${tone}`}>{value}</strong>
      <small>{detail}</small>
    </Card>
  )
}

export function CanarySparkline({ runs }: { runs: CanaryResult[] }) {
  const last = runs.slice(-20)
  return (
    <div className="canary-sparkline" aria-label="Last 20 canary runs">
      {last.map((run, index) => (
        <span
          key={`${run.ts}-${index}`}
          className={run.ok ? 'canary-ok' : 'canary-fail'}
          title={`${formatTimestamp(run.ts)} · ${run.ok ? 'OK' : (run.error ?? 'Failed')}`}
        />
      ))}
    </div>
  )
}

export function ContainerGrid({
  containers,
}: {
  containers: Record<string, ContainerStatus>
}) {
  return (
    <div className="service-grid">
      {Object.entries(containers).map(([name, container]) => {
        const running = container.state === 'running'
        return (
          <Card className="service-card" key={name}>
            <div>
              <span className="service-name">{name}</span>
              <StatusBadge status={running ? 'ok' : 'warn'}>
                {container.state}
              </StatusBadge>
            </div>
            <dl>
              <div>
                <dt>Restarts</dt>
                <dd>{container.restarts ?? '—'}</dd>
              </div>
              <div>
                <dt>Checked</dt>
                <dd>
                  {container.started_at
                    ? formatTimestamp(Date.parse(container.started_at) / 1_000)
                    : '—'}
                </dd>
              </div>
            </dl>
            {container.error ? <p>{container.error}</p> : null}
          </Card>
        )
      })}
    </div>
  )
}

export function Section({
  title,
  children,
  action,
}: PropsWithChildren<{ title: string; action?: ReactNode }>) {
  return (
    <section className="content-section">
      <div className="section-heading">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}
