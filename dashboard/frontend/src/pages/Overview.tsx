import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ErrorState, LoadingState } from '../components/Feedback'
import {
  CanarySparkline,
  ContainerGrid,
  MetricCard,
  PageHeader,
  Section,
} from '../components/Operational'
import { Button, Card, Modal, StatusBadge, Tag } from '../components/Primitives'
import {
  useAgentIncidents,
  useAgentModeMutation,
  useAgentState,
  useChaosResetMutation,
  useInvestigateMutation,
  useResetMutation,
} from '../hooks/useAgent'
import { useEventStream } from '../hooks/useEventStream'
import { formatRelative, formatTimestamp } from '../lib/format'
import type { AgentMode } from '../types/api'

function containerMap(
  value: unknown,
): value is Record<
  string,
  { state: string; restarts?: number; started_at?: string; error?: string }
> {
  return typeof value === 'object' && value !== null && !('error' in value)
}

export function Overview() {
  const navigate = useNavigate()
  const stateQuery = useAgentState()
  const incidentsQuery = useAgentIncidents()
  const stream = useEventStream()
  const modeMutation = useAgentModeMutation()
  const investigate = useInvestigateMutation()
  const reset = useResetMutation()
  const chaosReset = useChaosResetMutation()
  const [resetOpen, setResetOpen] = useState(false)
  const [resetError, setResetError] = useState<string | null>(null)

  if (
    stateQuery.isLoading ||
    incidentsQuery.isLoading ||
    !stateQuery.data ||
    !incidentsQuery.data
  ) {
    return (
      <section className="page">
        <LoadingState label="Loading system overview" />
      </section>
    )
  }

  if (stateQuery.isError || incidentsQuery.isError) {
    return (
      <section className="page">
        <ErrorState
          title="Control Room is offline"
          message={
            stateQuery.error?.message ??
            incidentsQuery.error?.message ??
            'The Agent API could not be reached.'
          }
          onRetry={() => {
            void stateQuery.refetch()
            void incidentsQuery.refetch()
          }}
        />
      </section>
    )
  }

  const state = stateQuery.data
  const incidents = incidentsQuery.data
  const containers = containerMap(state.containers) ? state.containers : {}
  const containerEntries = Object.entries(containers)
  const healthy = containerEntries.filter(
    ([, container]) => container.state === 'running',
  ).length
  const active = incidents.filter(
    (incident) => incident.status === 'investigating',
  ).length
  const recovered = incidents.filter(
    (incident) => incident.status === 'recovered',
  ).length
  const latest = state.canary.at(-1)
  const currentIncident =
    state.incident ??
    incidents.find((incident) => incident.status === 'investigating') ??
    null

  async function resetAgent() {
    setResetError(null)
    const results = await Promise.allSettled([
      chaosReset.mutateAsync(),
      reset.mutateAsync(),
    ])
    const failures = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    )
    if (failures.length) {
      setResetError(
        failures
          .map((failure) =>
            failure.reason instanceof Error
              ? failure.reason.message
              : 'Reset failed',
          )
          .join(' · '),
      )
      return
    }
    stream.reset()
    setResetOpen(false)
  }

  return (
    <section className="page">
      <PageHeader
        eyebrow="Live overview"
        title="Reliability control room"
        description="Live system health, current agent activity, and incidents from the Agent API."
        actions={
          <>
            <Button
              variant="ghost"
              onClick={() => investigate.mutate()}
              disabled={investigate.isPending || state.busy}
            >
              Re-investigate
            </Button>
            <Button variant="ghost" onClick={() => setResetOpen(true)}>
              Reset
            </Button>
          </>
        }
      />

      {state.llm_ok === false ? (
        <div className="alert-banner" role="alert">
          <strong>LLM error</strong>
          <span>{state.llm_error ?? 'The configured LLM check failed.'}</span>
        </div>
      ) : null}

      <section className="mode-panel">
        <div>
          <Tag>Agent mode</Tag>
          <h2>{state.mode}</h2>
          <p>
            {state.mode === 'shadow'
              ? 'Proposes changes only; it does not execute them.'
              : state.mode === 'approval'
                ? 'Every state-changing action requires operator approval.'
                : 'Policy-permitted safe actions execute automatically.'}
          </p>
        </div>
        <div className="segmented">
          {(['shadow', 'approval', 'autonomous'] as AgentMode[]).map((mode) => (
            <button
              key={mode}
              className={state.mode === mode ? 'active' : ''}
              disabled={modeMutation.isPending}
              onClick={() => modeMutation.mutate(mode)}
            >
              {mode}
            </button>
          ))}
        </div>
      </section>

      <div className="metrics-grid">
        <MetricCard
          label="Monitored services"
          value={containerEntries.length}
          detail={`${healthy} currently running`}
          tone="info"
        />
        <MetricCard
          label="Healthy services"
          value={healthy}
          detail={`${containerEntries.length - healthy} not running`}
          tone={healthy === containerEntries.length ? 'ok' : 'warn'}
        />
        <MetricCard
          label="Active incidents"
          value={active}
          detail={state.busy ? 'Agent is busy' : 'Agent is idle'}
          tone={active ? 'warn' : 'ok'}
        />
        <MetricCard
          label="Recovered incidents"
          value={recovered}
          detail={`${incidents.length} total in this process`}
          tone="ok"
        />
      </div>

      <Section title="Customer journey">
        <Card className="journey-card">
          <div>
            <StatusBadge status={latest?.ok ? 'ok' : 'warn'}>
              {latest?.ok ? 'Journey OK' : 'Journey failing'}
            </StatusBadge>
            <p>
              {latest?.ok
                ? 'The latest canary completed the full ticket journey.'
                : (latest?.error ?? 'No canary result is available.')}
            </p>
          </div>
          <CanarySparkline runs={state.canary} />
        </Card>
      </Section>

      <Section title="Infrastructure health">
        {containerEntries.length ? (
          <ContainerGrid containers={containers} />
        ) : (
          <Card className="feedback-state">
            <p>No container health data was returned by the Agent API.</p>
          </Card>
        )}
      </Section>

      <div className="overview-grid">
        <Section
          title={
            currentIncident?.status === 'investigating'
              ? 'Active incident'
              : 'Latest incident'
          }
        >
          {currentIncident ? (
            <Card className="incident-summary-card">
              <div>
                <Tag>{currentIncident.id}</Tag>
                <StatusBadge
                  status={
                    currentIncident.status === 'investigating'
                      ? 'info'
                      : 'neutral'
                  }
                >
                  {currentIncident.status}
                </StatusBadge>
              </div>
              <h3>{currentIncident.trigger}</h3>
              <p>
                Started {formatRelative(currentIncident.started)} · Attempt{' '}
                {currentIncident.attempt}/{currentIncident.max_attempts}
              </p>
              <Button
                variant="link"
                onClick={() =>
                  navigate(
                    `/incidents/${encodeURIComponent(currentIncident.id)}`,
                  )
                }
              >
                Open incident →
              </Button>
            </Card>
          ) : (
            <Card className="feedback-state">
              <p>No active incident.</p>
            </Card>
          )}
        </Section>

        <Section title="Latest agent activity">
          <Card className="activity-list">
            {stream.events
              .slice(-6)
              .reverse()
              .map((event) => (
                <div key={event.id}>
                  <span>{event.type}</span>
                  <strong>{event.title}</strong>
                  <small>{formatTimestamp(event.ts)}</small>
                </div>
              ))}
            {stream.events.length === 0 ? (
              <p>No agent events have arrived yet.</p>
            ) : null}
          </Card>
        </Section>
      </div>

      <Modal
        open={resetOpen}
        title="Reset everything"
        onClose={() => setResetOpen(false)}
      >
        <p>
          This resets Chaos infrastructure, clears the agent history, and resets
          the event stream to ID 0.
        </p>
        {resetError ? <p className="error-text">{resetError}</p> : null}
        <div className="modal-actions">
          <Button variant="ghost" onClick={() => setResetOpen(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => void resetAgent()}
            disabled={reset.isPending || chaosReset.isPending}
          >
            Reset everything
          </Button>
        </div>
      </Modal>
    </section>
  )
}
