import { useEffect, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { ErrorState, LoadingState } from '../components/Feedback'
import { PageHeader, Section } from '../components/Operational'
import { Button, Card, Modal, StatusBadge, Tag } from '../components/Primitives'
import {
  useAgentIncident,
  useAgentState,
  useApprovalMutation,
  useContinueStepMutation,
  useInvestigateMutation,
  useStepModeMutation,
} from '../hooks/useAgent'
import { useEventStream } from '../hooks/useEventStream'
import { ApiError } from '../lib/api'
import {
  formatDuration,
  formatRelative,
  formatTimestamp,
  readString,
  toRecord,
} from '../lib/format'
import type { AgentEvent } from '../types/api'

type Tab = 'summary' | 'investigation' | 'plan' | 'execution' | 'verification'

function EventTimeline({ events }: { events: AgentEvent[] }) {
  return (
    <div className="event-timeline">
      {events.map((event) => (
        <article key={event.id} className={`event event-${event.type}`}>
          <div>
            <span>{event.type}</span>
            <time>{formatTimestamp(event.ts)}</time>
          </div>
          <h3>{event.title}</h3>
          {event.phase ? (
            <Tag>
              {event.phase} · {event.status ?? 'unknown'}
            </Tag>
          ) : null}
        </article>
      ))}
      {events.length === 0 ? (
        <p className="muted">No events are available for this incident.</p>
      ) : null}
    </div>
  )
}

export function IncidentDetail() {
  const { id } = useParams()
  const detailQuery = useAgentIncident(id ?? '')
  const stateQuery = useAgentState()
  const stream = useEventStream()
  const approvalMutation = useApprovalMutation()
  const continueStep = useContinueStepMutation()
  const stepMode = useStepModeMutation()
  const investigate = useInvestigateMutation()
  const [tab, setTab] = useState<Tab>('summary')
  const [now, setNow] = useState(() => Date.now() / 1_000)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() / 1_000), 1_000)
    return () => window.clearInterval(timer)
  }, [])

  if (!id) return <Navigate to="/incidents" replace />

  if (
    detailQuery.isLoading ||
    stateQuery.isLoading ||
    !detailQuery.data ||
    !stateQuery.data
  ) {
    return (
      <section className="page">
        <LoadingState label="Loading incident" />
      </section>
    )
  }

  if (detailQuery.isError || stateQuery.isError) {
    return (
      <section className="page">
        <ErrorState
          title="Incident unavailable"
          message={
            detailQuery.error?.message ??
            stateQuery.error?.message ??
            'The incident could not be loaded.'
          }
          onRetry={() => {
            void detailQuery.refetch()
            void stateQuery.refetch()
          }}
        />
      </section>
    )
  }

  const detail = detailQuery.data
  const state = stateQuery.data
  const events = stream.events.filter((event) => event.incident === id)
  const currentAttempt = detail.attempts.at(-1)
  const diagnosis = toRecord(currentAttempt?.diagnosis)
  const handoff = toRecord(detail.handoff)
  const pendingApproval = state.approvals.find(
    (approval) => approval.incident === id,
  )
  const pause = state.pause?.incident === id ? state.pause : null
  const phaseEvents = events.filter((event) => event.type === 'step')
  const currentPhase = phaseEvents.at(-1)?.phase ?? 'detect'
  const approvalSeconds = pendingApproval
    ? Math.max(0, pendingApproval.ts + state.approval_timeout_s - now)
    : 0
  const pauseSeconds = pause ? Math.max(0, pause.deadline - now) : 0

  function downloadBrief() {
    if (!detail.brief) return
    const url = URL.createObjectURL(
      new Blob([detail.brief], { type: 'text/markdown' }),
    )
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${detail.id}.md`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section className="page incident-page">
      <PageHeader
        eyebrow={detail.id}
        title={detail.trigger}
        description={`Detected ${formatRelative(detail.first_failure)} · ${detail.mode} mode`}
        actions={
          <>
            <Button
              variant="ghost"
              disabled={investigate.isPending || state.busy}
              onClick={() => investigate.mutate()}
            >
              Re-investigate
            </Button>
            <Button
              variant="ghost"
              disabled={stepMode.isPending}
              onClick={() => stepMode.mutate(!state.step_through)}
            >
              {state.step_through
                ? 'Disable step-through'
                : 'Enable step-through'}
            </Button>
            {detail.brief ? (
              <Button variant="ghost" onClick={downloadBrief}>
                Download .md
              </Button>
            ) : null}
          </>
        }
      />

      <div className="incident-header-strip">
        <StatusBadge
          status={
            detail.status === 'recovered'
              ? 'ok'
              : detail.status === 'investigating'
                ? 'info'
                : detail.status === 'partial'
                  ? 'warn'
                  : 'neutral'
          }
        >
          {detail.status}
        </StatusBadge>
        <span>
          Attempt {detail.attempt}/{detail.max_attempts}
        </span>
        <span>
          Duration {formatDuration(detail.started, detail.ended ?? now)}
        </span>
        <span>Current phase: {currentPhase}</span>
      </div>

      {pendingApproval ? (
        <Card className="approval-banner">
          <div>
            <strong>Approval required</strong>
            <p>
              {pendingApproval.tool} · expires in {Math.ceil(approvalSeconds)}s
            </p>
          </div>
          <Button
            onClick={() =>
              approvalMutation.mutate({
                id: pendingApproval.id,
                decision: 'approve',
              })
            }
            disabled={approvalMutation.isPending}
          >
            Approve
          </Button>
          <Button
            variant="ghost"
            onClick={() =>
              approvalMutation.mutate({
                id: pendingApproval.id,
                decision: 'deny',
              })
            }
            disabled={approvalMutation.isPending}
          >
            Deny
          </Button>
        </Card>
      ) : null}

      {pause ? (
        <Card className="pause-banner">
          <div>
            <strong>Step-through paused</strong>
            <p>
              {pause.tool} · auto-continue in {Math.ceil(pauseSeconds)}s
            </p>
          </div>
          <Button
            onClick={() => continueStep.mutate()}
            disabled={continueStep.isPending}
          >
            Continue
          </Button>
        </Card>
      ) : null}

      <div className="lifecycle">
        {['detect', 'diagnose', 'policy', 'act', 'verify', 'decision'].map(
          (phase) => (
            <span
              key={phase}
              className={currentPhase === phase ? 'current' : ''}
            >
              {phase}
            </span>
          ),
        )}
      </div>

      <div className="tabs" role="tablist">
        {(
          [
            ['summary', 'Summary'],
            ['investigation', 'Investigation'],
            ['plan', 'Recovery plan'],
            ['execution', 'Execution'],
            ['verification', 'Verification'],
          ] as Array<[Tab, string]>
        ).map(([value, label]) => (
          <button
            key={value}
            role="tab"
            aria-selected={tab === value}
            className={tab === value ? 'active' : ''}
            onClick={() => setTab(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'summary' ? (
        <div className="detail-grid">
          <Section title="Summary">
            <Card className="detail-card">
              <dl>
                <div>
                  <dt>Root cause</dt>
                  <dd>{readString(diagnosis.root_cause) || 'Not recorded'}</dd>
                </div>
                <div>
                  <dt>Confidence</dt>
                  <dd>
                    {typeof diagnosis.confidence === 'number'
                      ? `${Math.round(diagnosis.confidence * 100)}%`
                      : '—'}
                  </dd>
                </div>
                <div>
                  <dt>First failure</dt>
                  <dd>{formatTimestamp(detail.first_failure)}</dd>
                </div>
                <div>
                  <dt>Final outcome</dt>
                  <dd>{detail.status}</dd>
                </div>
              </dl>
            </Card>
          </Section>
          <Section title="Operator handoff">
            <Card className="detail-card">
              <h3>
                {readString(handoff.root_cause_hypothesis) || 'No hypothesis'}
              </h3>
              <p>
                {readString(handoff.still_broken) ||
                  'No known remaining failure.'}
              </p>
              {Array.isArray(handoff.suggested_operator_steps) ? (
                <ul>
                  {handoff.suggested_operator_steps.map((step, index) => (
                    <li key={index}>{String(step)}</li>
                  ))}
                </ul>
              ) : null}
            </Card>
          </Section>
        </div>
      ) : null}

      {tab === 'investigation' ? (
        <Section title="Investigation">
          <Card className="detail-card">
            <h3>Diagnosis</h3>
            <p>
              {readString(diagnosis.root_cause) || 'No diagnosis recorded.'}
            </p>
            {Array.isArray(diagnosis.evidence) ? (
              <ul>
                {diagnosis.evidence.map((item, index) => (
                  <li key={index}>{String(item)}</li>
                ))}
              </ul>
            ) : null}
          </Card>
          <EventTimeline
            events={events.filter((event) =>
              ['thought', 'tool', 'result', 'incident'].includes(event.type),
            )}
          />
        </Section>
      ) : null}

      {tab === 'plan' ? (
        <Section title="Recovery plan">
          <Card className="detail-card">
            <h3>Planned action</h3>
            <p>
              {readString(diagnosis.planned_action) ||
                'No planned action was recorded.'}
            </p>
          </Card>
          <EventTimeline
            events={events.filter((event) => event.type === 'policy')}
          />
        </Section>
      ) : null}

      {tab === 'execution' ? (
        <Section title="Execution timeline">
          <EventTimeline
            events={events.filter((event) =>
              ['tool', 'result', 'policy', 'approval', 'system'].includes(
                event.type,
              ),
            )}
          />
        </Section>
      ) : null}

      {tab === 'verification' ? (
        <Section title="Independent verification">
          <Card className="detail-card">
            <h3>{readString(currentAttempt?.verdict) || 'Pending'}</h3>
            <p>
              {events.find((event) => event.type === 'verify')?.title ??
                'No verifier result is available.'}
            </p>
          </Card>
          <EventTimeline
            events={events.filter((event) =>
              ['verify', 'report'].includes(event.type),
            )}
          />
        </Section>
      ) : null}

      <Section title="Live event timeline">
        <EventTimeline events={events} />
      </Section>

      <Modal
        open={Boolean(pendingApproval)}
        title="Approval required"
        onClose={() => undefined}
      >
        {pendingApproval ? (
          <>
            <p>{pendingApproval.reason}</p>
            <pre>{JSON.stringify(pendingApproval.args, null, 2)}</pre>
            <p>Expires in {Math.ceil(approvalSeconds)} seconds.</p>
            {approvalMutation.isError ? (
              <p className="error-text">
                {approvalMutation.error instanceof ApiError &&
                approvalMutation.error.status === 404
                  ? 'This approval expired.'
                  : approvalMutation.error.message}
              </p>
            ) : null}
            <div className="modal-actions">
              <Button
                variant="ghost"
                onClick={() =>
                  approvalMutation.mutate({
                    id: pendingApproval.id,
                    decision: 'deny',
                  })
                }
              >
                Deny
              </Button>
              <Button
                onClick={() =>
                  approvalMutation.mutate({
                    id: pendingApproval.id,
                    decision: 'approve',
                  })
                }
              >
                Approve
              </Button>
            </div>
          </>
        ) : null}
      </Modal>
    </section>
  )
}
