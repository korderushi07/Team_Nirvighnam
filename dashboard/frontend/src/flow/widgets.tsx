/** Project-level widgets shared by several pages. */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { formatDuration } from '../lib/format'
import { cut } from './incident'
import {
  Ago,
  DataTable,
  EmptyState,
  HealthPill,
  SeverityTag,
  StatusPill,
  Unavailable,
  type Column,
} from './kit'
import {
  formatMs,
  type ActivityEvent,
  type ActivityKind,
  type IncidentView,
  type ProjectKind,
  type ServiceRow,
} from './model'
import { Dot, Icon } from './ui'

/* ------------------------------------------------------------------ services */

export function ServiceTable({
  services,
  kind,
  loading,
}: {
  services: ServiceRow[]
  kind: ProjectKind
  loading?: boolean
}) {
  const columns: Array<Column<ServiceRow>> = [
    {
      key: 'name',
      header: 'Service',
      render: (s) => (
        <div className="cell-main">
          <b>{s.name}</b>
          {s.container ? <span className="mono dim">{s.container}</span> : null}
        </div>
      ),
    },
    {
      key: 'health',
      header: 'Status',
      render: (s) => <HealthPill health={s.health} />,
    },
    {
      key: 'state',
      header: 'Container',
      render: (s) => <span className="mono">{s.state}</span>,
      hideSm: true,
    },
    {
      key: 'restarts',
      header: 'Restarts',
      align: 'right',
      render: (s) => <span className="mono">{s.restarts ?? '–'}</span>,
    },
  ]
  if (kind === 'managed') {
    columns.push(
      {
        key: 'http',
        header: 'HTTP',
        align: 'right',
        render: (s) => (
          <span
            className={`mono ${s.httpStatus && s.httpStatus < 400 ? '' : 'bad-t'}`}
          >
            {s.httpStatus ?? (s.endpoint ? 'no response' : '–')}
          </span>
        ),
      },
      {
        key: 'latency',
        header: 'Response',
        align: 'right',
        render: (s) => <span className="mono">{formatMs(s.latencyMs)}</span>,
      },
      {
        key: 'allow',
        header: 'Healing',
        hideSm: true,
        render: (s) =>
          s.allowlisted ? (
            <span className="tag ok">restart allowed</span>
          ) : (
            <span className="tag">observe only</span>
          ),
      },
    )
  }
  columns.push({
    key: 'problem',
    header: 'Last observation',
    hideSm: true,
    render: (s) =>
      s.problems.length ? (
        <span className="bad-t trunc-2" title={s.problems.join('\n')}>
          {cut(s.problems[0], 90)}
        </span>
      ) : (
        <span className="dim">
          {s.runtime ??
            s.database ??
            (s.health === 'healthy' ? 'No problems reported' : '–')}
        </span>
      ),
  })
  return (
    <DataTable
      columns={columns}
      rows={services}
      rowKey={(s) => s.name}
      empty={
        <EmptyState
          compact
          icon={<Icon.Server size={18} />}
          title={loading ? 'Loading services…' : 'No services reported'}
        >
          {kind === 'managed'
            ? 'No containers with this project’s label were discovered. Start the target Compose service and run discovery from Settings.'
            : 'The agent did not report container status.'}
        </EmptyState>
      }
    />
  )
}

/* ------------------------------------------------------------------ incidents */

export function duration(i: IncidentView) {
  return formatDuration(i.started, i.ended ?? Date.now() / 1000)
}

export function IncidentTable({
  incidents,
  projectId,
  compact = false,
  empty,
}: {
  incidents: IncidentView[]
  projectId: string
  compact?: boolean
  empty?: React.ReactNode
}) {
  const navigate = useNavigate()
  const columns: Array<Column<IncidentView>> = [
    {
      key: 'id',
      header: 'Incident',
      render: (i) => (
        <div className="cell-main">
          <b className="mono">
            {i.id.length > 24 ? `${i.id.slice(0, 24)}…` : i.id}
          </b>
          <span className="dim trunc-2">
            {cut(i.rootCause ?? i.trigger, compact ? 90 : 140)}
          </span>
        </div>
      ),
    },
    {
      key: 'sev',
      header: 'Severity',
      render: (i) => <SeverityTag severity={i.severity} />,
      hideSm: compact,
    },
    {
      key: 'status',
      header: 'Status',
      render: (i) => <StatusPill status={i.status} />,
    },
  ]
  if (!compact) {
    columns.push(
      {
        key: 'affected',
        header: 'Affected',
        hideSm: true,
        render: (i) =>
          i.affected.length ? (
            <span className="chips-inline">
              {i.affected.map((a) => (
                <span className="tag" key={a}>
                  {a}
                </span>
              ))}
            </span>
          ) : (
            <span className="dim">–</span>
          ),
      },
      {
        key: 'verify',
        header: 'Verification',
        hideSm: true,
        render: (i) =>
          i.verification ? (
            <span className={i.verification.passed ? 'ok-t' : 'bad-t'}>
              {i.verification.passed ? 'Passed' : 'Failed'}
            </span>
          ) : (
            <span className="dim">
              {i.status === 'investigating' ? 'Pending' : 'Not run'}
            </span>
          ),
      },
      {
        key: 'dur',
        header: 'Duration',
        align: 'right',
        hideSm: true,
        render: (i) => <span className="mono">{duration(i)}</span>,
      },
    )
  }
  columns.push({
    key: 'started',
    header: 'Started',
    align: 'right',
    render: (i) => <Ago ts={i.started} />,
  })
  return (
    <DataTable
      columns={columns}
      rows={incidents}
      rowKey={(i) => i.id}
      onRowClick={(i) =>
        navigate(`/p/${projectId}/incidents/${encodeURIComponent(i.id)}`)
      }
      empty={
        empty ?? (
          <EmptyState compact title="No incidents">
            When a health check fails, the agent opens an incident and its work
            appears here.
          </EmptyState>
        )
      }
    />
  )
}

/* ------------------------------------------------------------------ activity */

export const KIND_META: Record<
  ActivityKind,
  { label: string; icon: React.ReactNode }
> = {
  thought: { label: 'Thought', icon: <Icon.Spark size={14} /> },
  tool: { label: 'Tool', icon: <Icon.Box size={14} /> },
  policy: { label: 'Policy', icon: <Icon.Shield size={14} /> },
  verify: { label: 'Verify', icon: <Icon.Proof size={14} /> },
  incident: { label: 'Incident', icon: <Icon.Alert size={14} /> },
  system: { label: 'System', icon: <Icon.Server size={14} /> },
}

function json(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

export function ActivityItem({
  event,
  expandable = true,
}: {
  event: ActivityEvent
  expandable?: boolean
}) {
  const [open, setOpen] = useState(false)
  const meta = KIND_META[event.kind]
  const hasDetail = expandable && (event.detail != null || event.output != null)
  const time = new Date(event.ts * 1000).toLocaleTimeString([], {
    hour12: false,
  })
  return (
    <div className={`act kind-${event.kind} ${open ? 'open' : ''}`}>
      <button
        className="act-row"
        onClick={() => hasDetail && setOpen(!open)}
        aria-expanded={hasDetail ? open : undefined}
        disabled={!hasDetail}
      >
        <span className="act-time mono dim">{time}</span>
        <span className={`act-kind k-${event.kind} ${event.tone}`}>
          {meta.icon}
          <span className="hide-sm">{meta.label}</span>
        </span>
        <span className="act-title">
          {cut(event.title, 240)}
          {event.count > 1 ? <span className="tag">×{event.count}</span> : null}
        </span>
        <span className="act-meta">
          {event.incident ? (
            <span className="tag mono hide-sm">{cut(event.incident, 22)}</span>
          ) : null}
          {event.durationMs != null ? (
            <span className="mono dim" title="Time from call to result">
              <Icon.Clock size={12} /> {formatMs(event.durationMs)}
            </span>
          ) : null}
          {hasDetail ? <Icon.ChevronDown size={14} /> : null}
        </span>
      </button>
      {open ? (
        <div className="act-detail">
          {event.count > 1 ? (
            <p className="dim">
              Repeated {event.count} times between{' '}
              {new Date(event.firstTs * 1000).toLocaleTimeString()} and{' '}
              {new Date(event.ts * 1000).toLocaleTimeString()}. Showing the
              latest payload.
            </p>
          ) : null}
          {event.detail != null ? (
            <div>
              <span className="act-label">Input</span>
              <pre>{cut(json(event.detail), 4000)}</pre>
            </div>
          ) : null}
          {event.output ? (
            <div>
              <span className="act-label">Result · {event.output.title}</span>
              {event.output.detail != null ? (
                <pre>{cut(json(event.output.detail), 4000)}</pre>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function ActivityFeed({
  events,
  limit = 8,
}: {
  events: ActivityEvent[]
  limit?: number
}) {
  if (!events.length)
    return (
      <EmptyState
        compact
        icon={<Icon.Timeline size={18} />}
        title="No agent activity yet"
      >
        Health checks, diagnoses, tool calls and policy decisions appear here as
        they happen.
      </EmptyState>
    )
  return (
    <div className="act-list">
      {events.slice(0, limit).map((e) => (
        <ActivityItem key={e.id} event={e} expandable={false} />
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ resources */

export function ResourceUsage() {
  return (
    <Unavailable title="CPU & memory" icon={<Icon.Server size={15} />}>
      The connector reads container state, restarts and HTTP health only. It
      does not collect CPU or memory metrics, so none are shown here.
    </Unavailable>
  )
}

export function LiveDot({ tone }: { tone: Parameters<typeof Dot>[0]['tone'] }) {
  return <Dot tone={tone} live />
}
