import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ErrorState, LoadingState } from '../components/Feedback'
import { PageHeader } from '../components/Operational'
import { Card, StatusBadge, Tag } from '../components/Primitives'
import { useAgentIncidents } from '../hooks/useAgent'
import { formatDuration, formatRelative, formatTimestamp } from '../lib/format'
import type { IncidentStatus } from '../types/api'

export function Incidents() {
  const navigate = useNavigate()
  const query = useAgentIncidents()
  const [status, setStatus] = useState<'all' | IncidentStatus>('all')
  const [search, setSearch] = useState('')
  const [now] = useState(() => Date.now() / 1_000)

  const incidents = useMemo(() => {
    if (!query.data) return []
    return query.data.filter((incident) => {
      const statusMatch = status === 'all' || incident.status === status
      const searchMatch =
        search.trim() === '' ||
        `${incident.id} ${incident.trigger}`
          .toLowerCase()
          .includes(search.trim().toLowerCase())
      return statusMatch && searchMatch
    })
  }, [query.data, search, status])

  if (query.isLoading) {
    return (
      <section className="page">
        <LoadingState label="Loading incidents" />
      </section>
    )
  }

  if (query.isError) {
    return (
      <section className="page">
        <ErrorState
          title="Incidents unavailable"
          message={query.error.message}
          onRetry={() => void query.refetch()}
        />
      </section>
    )
  }

  return (
    <section className="page">
      <PageHeader
        eyebrow="Incident management"
        title="Incidents"
        description="Incident records currently held by the Agent process."
      />

      <div className="filters">
        <input
          aria-label="Search incidents"
          placeholder="Search incident ID or trigger"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select
          aria-label="Filter incident status"
          value={status}
          onChange={(event) =>
            setStatus(event.target.value as 'all' | IncidentStatus)
          }
        >
          <option value="all">All statuses</option>
          <option value="investigating">Investigating</option>
          <option value="recovered">Recovered</option>
          <option value="partial">Partial</option>
          <option value="escalated">Escalated</option>
        </select>
      </div>

      <Card className="table-card">
        <table>
          <thead>
            <tr>
              <th>Incident</th>
              <th>Trigger</th>
              <th>Status</th>
              <th>Detected</th>
              <th>Duration</th>
              <th>Attempts</th>
            </tr>
          </thead>
          <tbody>
            {incidents.map((incident) => {
              const ended = incident.ended ?? now
              return (
                <tr
                  key={incident.id}
                  className="clickable-row"
                  onClick={() =>
                    navigate(`/incidents/${encodeURIComponent(incident.id)}`)
                  }
                >
                  <td>
                    <Tag>{incident.id}</Tag>
                  </td>
                  <td>{incident.trigger}</td>
                  <td>
                    <StatusBadge
                      status={
                        incident.status === 'recovered'
                          ? 'ok'
                          : incident.status === 'investigating'
                            ? 'info'
                            : incident.status === 'partial'
                              ? 'warn'
                              : 'neutral'
                      }
                    >
                      {incident.status}
                    </StatusBadge>
                  </td>
                  <td title={formatTimestamp(incident.first_failure)}>
                    {formatRelative(incident.first_failure)}
                  </td>
                  <td>{formatDuration(incident.started, ended)}</td>
                  <td>
                    {incident.attempt}/{incident.max_attempts}
                  </td>
                </tr>
              )
            })}
            {incidents.length === 0 ? (
              <tr>
                <td colSpan={6}>No incidents match the current filters.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </Card>
    </section>
  )
}
