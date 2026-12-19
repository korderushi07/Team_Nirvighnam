import { useState } from 'react'
import { ErrorState, LoadingState } from '../components/Feedback'
import {
  CanarySparkline,
  ContainerGrid,
  MetricCard,
  PageHeader,
  Section,
} from '../components/Operational'
import { Card, Tag } from '../components/Primitives'
import { useAgentEvents, useAgentState } from '../hooks/useAgent'
import { formatTimestamp } from '../lib/format'

type Tab = 'services' | 'metrics' | 'dependencies' | 'logs'

function containerMap(
  value: unknown,
): value is Record<
  string,
  { state: string; restarts?: number; started_at?: string; error?: string }
> {
  return typeof value === 'object' && value !== null && !('error' in value)
}

export function Observability() {
  const [tab, setTab] = useState<Tab>('services')
  const stateQuery = useAgentState()
  const eventsQuery = useAgentEvents(0)

  if (stateQuery.isLoading || !stateQuery.data) {
    return (
      <section className="page">
        <LoadingState label="Loading observability" />
      </section>
    )
  }

  if (stateQuery.isError) {
    return (
      <section className="page">
        <ErrorState
          title="Observability is offline"
          message={stateQuery.error.message}
          onRetry={() => void stateQuery.refetch()}
        />
      </section>
    )
  }

  const state = stateQuery.data
  const containers = containerMap(state.containers) ? state.containers : {}
  const queue = 'error' in state.queue ? null : state.queue
  const orders = Array.isArray(state.orders) ? state.orders : []

  return (
    <section className="page">
      <PageHeader
        eyebrow="Observability"
        title="Infrastructure health"
        description="Only metrics exposed by the Agent API are shown."
      />

      <div className="tabs" role="tablist">
        {(['services', 'metrics', 'dependencies', 'logs'] as Tab[]).map(
          (item) => (
            <button
              key={item}
              role="tab"
              aria-selected={tab === item}
              className={tab === item ? 'active' : ''}
              onClick={() => setTab(item)}
            >
              {item}
            </button>
          ),
        )}
      </div>

      {tab === 'services' ? (
        <Section title="Services">
          {Object.keys(containers).length ? (
            <ContainerGrid containers={containers} />
          ) : (
            <Card className="feedback-state">
              <p>Container status is unavailable.</p>
            </Card>
          )}
          <div className="metrics-grid compact">
            <MetricCard
              label="Queue depth"
              value={queue?.depth ?? '—'}
              detail={queue ? 'Jobs waiting' : 'Queue unavailable'}
              tone="info"
            />
            <MetricCard
              label="Dead letter"
              value={queue?.dead_letter ?? '—'}
              detail={queue ? 'Jobs requiring review' : 'Queue unavailable'}
              tone={queue && queue.dead_letter > 0 ? 'warn' : 'neutral'}
            />
          </div>
        </Section>
      ) : null}

      {tab === 'metrics' ? (
        <Section title="Available metrics">
          <Card className="metric-panel">
            <div>
              <Tag>Customer journey</Tag>
              <h2>{state.canary.at(-1)?.ok ? 'Passing' : 'Failing'}</h2>
              <p>
                {state.canary.at(-1)?.error ??
                  'Latest canary completed successfully.'}
              </p>
            </div>
            <CanarySparkline runs={state.canary} />
          </Card>
          <div className="metrics-grid">
            <MetricCard
              label="Consecutive failures"
              value={state.consecutive_failures}
              detail="Canary failure streak"
              tone={state.consecutive_failures ? 'warn' : 'ok'}
            />
            <MetricCard
              label="Queue depth"
              value={queue?.depth ?? '—'}
              detail="Jobs waiting"
              tone="info"
            />
            <MetricCard
              label="Dead letter"
              value={queue?.dead_letter ?? '—'}
              detail="Jobs requiring review"
              tone={queue && queue.dead_letter > 0 ? 'warn' : 'neutral'}
            />
          </div>
          <Card className="table-card">
            <table>
              <thead>
                <tr>
                  <th>Ticket status</th>
                  <th>Orders</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((row) => (
                  <tr key={row.ticket_status}>
                    <td>{row.ticket_status}</td>
                    <td>{row.n}</td>
                  </tr>
                ))}
                {orders.length === 0 ? (
                  <tr>
                    <td colSpan={2}>No order counts returned.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </Card>
        </Section>
      ) : null}

      {tab === 'dependencies' ? (
        <Section title="Dependencies">
          <Card className="feedback-state">
            <p>
              The backend does not expose a dependency graph. No relationship
              data is invented.
            </p>
          </Card>
        </Section>
      ) : null}

      {tab === 'logs' ? (
        <Section title="Agent activity log">
          {eventsQuery.isLoading ? <LoadingState /> : null}
          {eventsQuery.isError ? (
            <ErrorState
              title="Event log unavailable"
              message={eventsQuery.error.message}
              onRetry={() => void eventsQuery.refetch()}
            />
          ) : null}
          {eventsQuery.data ? (
            <Card className="table-card">
              <table>
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Type</th>
                    <th>Message</th>
                    <th>Incident</th>
                  </tr>
                </thead>
                <tbody>
                  {eventsQuery.data.map((event) => (
                    <tr key={event.id}>
                      <td>{formatTimestamp(event.ts)}</td>
                      <td>{event.type}</td>
                      <td>{event.title}</td>
                      <td>{event.incident ?? '—'}</td>
                    </tr>
                  ))}
                  {eventsQuery.data.length === 0 ? (
                    <tr>
                      <td colSpan={4}>No events available.</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </Card>
          ) : null}
        </Section>
      ) : null}
    </section>
  )
}
