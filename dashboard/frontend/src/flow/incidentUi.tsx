import { useState } from 'react'
import type { ReactNode } from 'react'
import { useMutation } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { readString, toRecord } from '../lib/format'
import type {
  AgentEvent,
  AgentState,
  Approval,
  IncidentDetail,
  IncidentSummary,
} from '../types/api'
import {
  clock,
  cut,
  groupByAttempt,
  mmss,
  phaseViews,
  readCalls,
  readDiagnosis,
  stepTone,
  type Diagnosis,
  type PhaseKey,
  type PhaseView,
} from './incident'
import { Markdown } from './Markdown'
import { useProjectContext } from './ProjectLayout'
import { Dot, Icon, useNow } from './ui'

/* ------------------------------------------------------------------ progress strip */

export function PhaseStrip({
  views,
  selected,
  onSelect,
}: {
  views: PhaseView[]
  selected?: PhaseKey
  onSelect?: (key: PhaseKey) => void
}) {
  return (
    <div className="strip" role="list" aria-label="Recovery phases">
      {views.map((view, index) => {
        const tone = stepTone(view.status)
        const previous = views[index - 1]
        // A connector fills only when the earlier phase really finished, from backend step events.
        const reached = previous
          ? stepTone(previous.status) === 'ok' ||
            stepTone(previous.status) === 'bad'
          : false
        const lineTone =
          previous && stepTone(previous.status) === 'bad' ? 'bad' : ''
        const body = (
          <>
            <span className="strip-mark" aria-hidden="true">
              {tone === 'ok' ? (
                <Icon.Check size={12} />
              ) : tone === 'bad' ? (
                <Icon.Cross size={12} />
              ) : null}
            </span>
            {view.label}
            <span className="sr-only">: {view.summary}</span>
          </>
        )
        const cls = `strip-step ${tone} ${view.status === 'waiting' ? 'waiting' : ''} ${selected === view.key ? 'sel' : ''}`
        return (
          <span className="strip-item" key={view.key} role="listitem">
            {index > 0 ? (
              <span className={`strip-line ${lineTone}`} aria-hidden="true">
                <motion.i
                  initial={false}
                  animate={{ scaleX: reached ? 1 : 0 }}
                  transition={{ duration: 0.3, ease: 'easeOut' }}
                />
              </span>
            ) : null}
            {onSelect ? (
              <button
                className={cls}
                onClick={() => onSelect(view.key)}
                title={view.summary}
                aria-pressed={selected === view.key}
              >
                {body}
              </button>
            ) : (
              <span className={cls} title={view.summary}>
                {body}
              </span>
            )}
          </span>
        )
      })}
    </div>
  )
}

/* ------------------------------------------------------------------ approvals + pause */

export function ApprovalCard({
  approval,
  timeoutSeconds,
}: {
  approval: Approval
  timeoutSeconds: number
}) {
  const { backend } = useProjectContext()
  const decide = useMutation({
    mutationFn: ({
      id,
      decision,
    }: {
      id: string
      decision: 'approve' | 'deny'
    }) => backend.approve(id, decision),
    onSuccess: backend.refresh,
  })
  const now = useNow()
  const left = approval.ts + timeoutSeconds - now / 1000
  return (
    <div className="callout warn">
      <div className="callout-h">
        <Dot tone="warn" live /> Approval needed
        <span className="dim mono right">auto-denies in {mmss(left)}</span>
      </div>
      <code className="block">
        {approval.tool}({cut(approval.args, 160)})
      </code>
      <p className="dim">{approval.reason}</p>
      <div className="callout-actions">
        <button
          className="btn sm ok"
          disabled={decide.isPending}
          onClick={() =>
            decide.mutate({ id: approval.id, decision: 'approve' })
          }
        >
          Approve
        </button>
        <button
          className="btn sm bad"
          disabled={decide.isPending}
          onClick={() => decide.mutate({ id: approval.id, decision: 'deny' })}
        >
          Deny
        </button>
      </div>
    </div>
  )
}

export function PauseCard({
  pause,
}: {
  pause: NonNullable<AgentState['pause']>
}) {
  const { backend } = useProjectContext()
  const next = useMutation({
    mutationFn: backend.continueStep,
    onSuccess: backend.refresh,
  })
  const now = useNow()
  return (
    <div className="callout info">
      <div className="callout-h">
        <Dot tone="info" live /> Paused before the next step
        <span className="dim mono right">
          continues in {mmss(pause.deadline - now / 1000)}
        </span>
      </div>
      <code className="block">
        {pause.tool}({cut(pause.args, 140)})
      </code>
      {pause.why ? <p className="dim">{cut(pause.why, 240)}</p> : null}
      <div className="callout-actions">
        <button
          className="btn sm"
          disabled={next.isPending}
          onClick={() => next.mutate()}
        >
          Continue
        </button>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ outcome */

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item)) : []
}

export function Outcome({
  incident,
  detail,
  verifyWhy,
}: {
  incident: IncidentSummary
  detail: IncidentDetail | undefined
  verifyWhy: string
}) {
  const { backend } = useProjectContext()
  const replay = useMutation({
    mutationFn: ({
      incidentId,
      jobId,
      decision,
    }: {
      incidentId: string
      jobId: string
      decision: 'approve' | 'deny'
    }) => backend.replay(incidentId, jobId, decision),
    onSuccess: backend.refresh,
  })
  if (incident.status === 'investigating') return null
  const handoff = toRecord(detail?.handoff)
  const replays = Array.isArray(handoff.proposed_replays)
    ? handoff.proposed_replays.map((item) => toRecord(item))
    : []

  if (incident.status === 'recovered') {
    return (
      <div className="callout ok">
        <div className="callout-h">Resolved by the agent</div>
        <p className="dim">{verifyWhy || 'The verifier confirmed recovery.'}</p>
      </div>
    )
  }

  if (incident.status === 'escalated') {
    const attempts = Array.isArray(handoff.attempts)
      ? handoff.attempts.map((a) => toRecord(a))
      : []
    const steps = strings(handoff.suggested_operator_steps)
    return (
      <div className="callout bad">
        <div className="callout-h">
          Needs an operator
          <span className="dim right">
            {incident.escalation_reason ??
              readString(handoff.escalation_reason)}
          </span>
        </div>
        <p>
          {readString(handoff.root_cause_hypothesis) ||
            'No root cause recorded.'}
        </p>
        {attempts.length ? (
          <ul className="plain">
            {attempts.map((attempt, index) => (
              <li key={index}>
                #{String(attempt.n)} {cut(attempt.action ?? 'no action', 120)} →{' '}
                {String(attempt.verdict ?? 'not verified')}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="dim">
          Still broken: {readString(handoff.still_broken) || 'unknown'}
        </p>
        {steps.length ? (
          <ol className="plain">
            {steps.map((step, index) => (
              <li key={index}>{cut(step, 300)}</li>
            ))}
          </ol>
        ) : null}
      </div>
    )
  }

  const notes = [
    ...new Set(replays.map((item) => readString(item.note)).filter(Boolean)),
  ]
  return (
    <div className="callout warn">
      <div className="callout-h">Mitigated, follow-up needed</div>
      <p className="dim">
        Still broken: {readString(handoff.still_broken) || 'see report'}
      </p>
      {replays.length ? (
        <div className="replays">
          {replays.map((item) => {
            const jobId = String(item.job_id)
            const status = readString(item.status)
            return (
              <div className="replay" key={jobId}>
                <span>
                  Replay <code>{jobId}</code> for order #{String(item.order_id)}
                </span>
                {status ? (
                  <span className="mono dim">
                    {status}: {cut(item.result, 80)}
                  </span>
                ) : (
                  <span className="callout-actions">
                    <button
                      className="btn sm ok"
                      disabled={replay.isPending}
                      onClick={() =>
                        replay.mutate({
                          incidentId: incident.id,
                          jobId,
                          decision: 'approve',
                        })
                      }
                    >
                      Approve
                    </button>
                    <button
                      className="btn sm"
                      disabled={replay.isPending}
                      onClick={() =>
                        replay.mutate({
                          incidentId: incident.id,
                          jobId,
                          decision: 'deny',
                        })
                      }
                    >
                      Dismiss
                    </button>
                  </span>
                )}
              </div>
            )
          })}
        </div>
      ) : null}
      {notes.map((note) => (
        <p className="dim note" key={note}>
          {note}
        </p>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ helpers */

export function latestDiagnosis(
  detail: IncidentDetail | undefined,
): Diagnosis | null {
  const attempts = detail?.attempts ?? []
  for (let i = attempts.length - 1; i >= 0; i -= 1) {
    const diagnosis = readDiagnosis(attempts[i].diagnosis)
    if (diagnosis) return diagnosis
  }
  return null
}

export function latestVerify(
  events: AgentEvent[],
): Record<string, unknown> | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i]
    if (
      event.type === 'step' &&
      event.phase === 'verify' &&
      event.status !== 'running' &&
      event.detail
    ) {
      return toRecord(event.detail)
    }
  }
  return null
}

export function DiagnosisBlock({
  diagnosis,
  hideCause = false,
}: {
  diagnosis: Diagnosis
  hideCause?: boolean
}) {
  return (
    <div className="diag">
      {hideCause ? null : <p>{diagnosis.rootCause}</p>}
      {diagnosis.evidence.length ? (
        <ul className="plain">
          {diagnosis.evidence.slice(0, 4).map((item, index) => (
            <li key={index}>{cut(item, 220)}</li>
          ))}
        </ul>
      ) : null}
      {diagnosis.plannedAction ? (
        <p className="dim">
          Planned: <code>{cut(diagnosis.plannedAction, 160)}</code>
        </p>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ phase detail */

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv">
      <span className="dim">{label}</span>
      <span>{children}</span>
    </div>
  )
}

function PhaseDetail({
  view,
  attemptEvents,
  rules,
  approvals,
  timeoutSeconds,
}: {
  view: PhaseView
  attemptEvents: AgentEvent[]
  rules: Record<string, string>
  approvals: Approval[]
  timeoutSeconds: number
}) {
  if (view.status === 'not reached') {
    return (
      <p className="dim">Not reached. The attempt ended before this step.</p>
    )
  }
  if (view.key === 'diagnose') {
    const calls = readCalls(attemptEvents)
    const diagnosis = [...view.events]
      .reverse()
      .map((event) => readDiagnosis(toRecord(event.detail).diagnosis))
      .find(Boolean)
    return (
      <div>
        {calls.length === 0 ? (
          <p className="dim">No read-only tool calls yet.</p>
        ) : null}
        {calls.map((call, index) => (
          <div className="call" key={index}>
            <code>{cut(call.tool, 140)}</code>
            {call.why ? (
              <p className="dim italic">{cut(call.why, 220)}</p>
            ) : null}
            {call.result ? (
              <p className="mono dim">→ {cut(call.result, 260)}</p>
            ) : null}
          </div>
        ))}
        {diagnosis ? <DiagnosisBlock diagnosis={diagnosis} /> : null}
      </div>
    )
  }

  if (view.key === 'policy') {
    if (view.events.length === 0)
      return <p className="dim">No state-changing action proposed yet.</p>
    return (
      <div>
        {view.events.map((event) => {
          const detail = toRecord(event.detail)
          const ruleList = Array.isArray(detail.rules)
            ? detail.rules.map((r) => toRecord(r))
            : []
          return (
            <div className="call" key={event.id}>
              <code>
                {readString(detail.tool)} {cut(detail.args, 120)}
              </code>
              <span className={`badge ${stepTone(event.status ?? '')}`}>
                {String(detail.decision ?? event.status).toUpperCase()}
              </span>
              <div className="rules">
                {ruleList.map((rule) => {
                  const id = String(rule.id)
                  return (
                    <div className="rule" key={id}>
                      <Dot tone={rule.ok ? 'ok' : 'bad'} />
                      <span className="mono">{id}</span>
                      <span className="dim">
                        {id === 'R0'
                          ? 'Diagnosis first'
                          : cut(rules[id] ?? '', 40)}
                      </span>
                      <span className="rule-note dim">
                        {cut(rule.note, 200)}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  if (view.key === 'act') {
    const done = view.events.filter((event) => event.status !== 'running')
    return (
      <div>
        {approvals.map((approval) => (
          <ApprovalCard
            key={approval.id}
            approval={approval}
            timeoutSeconds={timeoutSeconds}
          />
        ))}
        {done.length === 0 && approvals.length === 0 ? (
          <p className="dim">No action executed yet.</p>
        ) : null}
        {done.map((event) => {
          const detail = toRecord(event.detail)
          return (
            <div className="call" key={event.id}>
              <span className={`badge ${stepTone(event.status ?? '')}`}>
                {event.status}
              </span>{' '}
              <code>
                {readString(detail.tool)} {cut(detail.args, 140)}
              </code>
              <p className="dim">{event.title}</p>
              {detail.result != null ? (
                <details className="raw">
                  <summary>Result</summary>
                  <pre>{JSON.stringify(detail.result, null, 2)}</pre>
                </details>
              ) : null}
            </div>
          )
        })}
      </div>
    )
  }

  const verify = [...view.events]
    .reverse()
    .find((e) => e.status !== 'running' && e.detail)
  const running = view.events.at(-1)?.status === 'running'
  if (!verify) {
    return (
      <p className="dim">
        {running
          ? 'Verifying recovery over a time window…'
          : 'Runs automatically after every successful change.'}
      </p>
    )
  }
  const detail = toRecord(verify.detail)
  const checks = toRecord(detail.checks)
  const verdict = String(detail.verdict ?? '')
  if (Array.isArray(checks.services)) {
    // generic projects: container + project-defined HTTP health rules, per service
    return (
      <div>
        <p>
          <span className={`badge ${verdict === 'recovered' ? 'ok' : 'bad'}`}>
            {verdict.toUpperCase()}
          </span>{' '}
          <span className="dim">{readString(detail.why)}</span>
        </p>
        {checks.services.map((item) => {
          const service = toRecord(item)
          return (
            <Row key={String(service.service)} label={String(service.service)}>
              <Dot tone={service.passed ? 'ok' : 'bad'} /> container{' '}
              {service.container_running ? 'running' : 'not running'} · HTTP{' '}
              {String(service.http_status ?? '–')}
            </Row>
          )
        })}
      </div>
    )
  }
  const journeys = toRecord(checks.journeys)
  const stuck = Array.isArray(checks.stuck_orders) ? checks.stuck_orders : []
  const dups = Array.isArray(checks.duplicate_tickets)
    ? checks.duplicate_tickets
    : []
  return (
    <div>
      <p>
        <span
          className={`badge ${verdict === 'recovered' ? 'ok' : verdict === 'partial' ? 'warn' : 'bad'}`}
        >
          {verdict.toUpperCase()}
        </span>{' '}
        <span className="dim">{readString(detail.why)}</span>
      </p>
      <Row label={`Journey (${String(checks.canary_window_s ?? '?')}s window)`}>
        {String(journeys.passed ?? '?')}/{String(journeys.runs ?? '?')} passed
      </Row>
      <Row label="Queue">
        {String(checks.queue_depth ?? '?')} waiting ·{' '}
        {String(checks.dead_letter_depth ?? '?')} dead-letter
      </Row>
      <Row label="Stuck orders">{stuck.length}</Row>
      <Row label="Duplicate tickets">{dups.length}</Row>
    </div>
  )
}

/* ------------------------------------------------------------------ full incident body */

export function IncidentBody({
  incident,
  events,
  state,
}: {
  incident: IncidentSummary
  events: AgentEvent[]
  state: AgentState
}) {
  const { backend } = useProjectContext()
  const detail = backend.useIncidentDetail(incident.id)
  const incidentEvents = events.filter(
    (event) => event.incident === incident.id,
  )
  const groups = groupByAttempt(incidentEvents)
  const attempts = [...groups.keys()].filter((n) => n > 0).sort((a, b) => a - b)
  const [attempt, setAttempt] = useState<number | null>(null)
  const [phase, setPhase] = useState<PhaseKey | null>(null)

  const current =
    attempt !== null && attempts.includes(attempt)
      ? attempt
      : (attempts.at(-1) ?? 0)
  const closed = incident.status !== 'investigating'
  const isLast = current === attempts.at(-1)
  const attemptEvents = groups.get(current) ?? []
  const approvals = isLast
    ? state.approvals.filter((a) => a.incident === incident.id)
    : []
  const views = phaseViews(
    attemptEvents,
    closed || !isLast,
    approvals.length > 0,
  )
  const active = views.find(
    (view) => view.status === 'running' || view.status === 'waiting',
  )
  const fallback =
    [...views].reverse().find((view) => view.events.length)?.key ?? 'diagnose'
  const selected = phase ?? active?.key ?? fallback
  const view = views.find((v) => v.key === selected) ?? views[0]
  const verify = latestVerify(incidentEvents)
  const trigger = incidentEvents.find(
    (e) => e.type === 'step' && e.phase === 'detect',
  )

  const download = () => {
    if (!detail?.brief) return
    const url = URL.createObjectURL(
      new Blob([detail.brief], { type: 'text/markdown' }),
    )
    const link = document.createElement('a')
    link.href = url
    link.download = `${incident.id}.md`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="incident-body">
      <p className="dim">
        {trigger ? `${clock(trigger.ts)} · ` : ''}
        {incident.trigger}
      </p>

      {attempts.length > 1 ? (
        <div className="chips">
          {attempts.map((n) => (
            <button
              key={n}
              className={`chip ${n === current ? 'on' : ''}`}
              onClick={() => setAttempt(n)}
            >
              Attempt {n}
            </button>
          ))}
        </div>
      ) : null}

      {attempts.length === 0 ? (
        <p className="dim">
          {closed
            ? 'No step data for this incident.'
            : 'Detected. The first attempt is starting…'}
        </p>
      ) : (
        <>
          <PhaseStrip views={views} selected={selected} onSelect={setPhase} />
          <div className="detail">
            <PhaseDetail
              view={view}
              attemptEvents={attemptEvents}
              rules={state.policy_rules}
              approvals={approvals}
              timeoutSeconds={state.approval_timeout_s}
            />
          </div>
        </>
      )}

      <Outcome
        incident={incident}
        detail={detail}
        verifyWhy={readString(verify?.why)}
      />

      {detail?.brief ? (
        <details className="report">
          <summary>
            Incident report
            <button
              className="btn sm"
              onClick={(event) => {
                event.preventDefault()
                download()
              }}
            >
              Download .md
            </button>
          </summary>
          <Markdown source={detail.brief} />
        </details>
      ) : null}
    </div>
  )
}
