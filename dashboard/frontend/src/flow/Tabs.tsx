import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  useChaosResetMutation,
  useResetMutation,
  useStepModeMutation,
} from '../hooks/useAgent'
import { formatRelative } from '../lib/format'
import { useServiceLinks } from './config'
import { INCIDENT_LABEL, clock, cut } from './incident'
import { IncidentBody } from './incidentUi'
import { ModeSwitch } from './Overview'
import { useProjectContext } from './ProjectLayout'
import { removeProject, updateProject } from './store'
import { Badge, Dot } from './ui'

/* ------------------------------------------------------------------ incidents */

export function IncidentsTab() {
  const { incidents, state, events } = useProjectContext()
  const [open, setOpen] = useState<string | null>(null)
  const list = [...incidents].reverse()

  if (!state) return <div className="card pad dim">Loading…</div>
  if (list.length === 0) {
    return (
      <div className="card empty-card">
        <b>No incidents yet</b>
        <p className="dim">
          When something breaks, the agent's work and report appear here.
        </p>
      </div>
    )
  }

  return (
    <div className="card list">
      {list.map((incident) => {
        const [tone, label] = INCIDENT_LABEL[incident.status]
        const isOpen = open === incident.id
        return (
          <div
            className={`list-item ${isOpen ? 'open' : ''}`}
            key={incident.id}
          >
            <button
              className="list-head"
              onClick={() => setOpen(isOpen ? null : incident.id)}
              aria-expanded={isOpen}
            >
              <Dot tone={tone} live={incident.status === 'investigating'} />
              <b>{incident.id}</b>
              <span className="trunc dim">{cut(incident.trigger, 110)}</span>
              <span className="grow" />
              <Badge tone={tone}>{label}</Badge>
              <span className="dim mono">
                {formatRelative(incident.started)}
              </span>
            </button>
            {isOpen ? (
              <IncidentBody incident={incident} events={events} state={state} />
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

/* ------------------------------------------------------------------ activity */

const KINDS = [
  'all',
  'thought',
  'tool',
  'policy',
  'verify',
  'incident',
] as const

export function ActivityTab() {
  const { events } = useProjectContext()
  const [kind, setKind] = useState<(typeof KINDS)[number]>('all')
  const list = events
    .filter(
      (event) =>
        event.type !== 'step' && (kind === 'all' || event.type === kind),
    )
    .slice(-200)
    .reverse()

  return (
    <div className="stack gap">
      <div className="chips">
        {KINDS.map((k) => (
          <button
            key={k}
            className={`chip ${kind === k ? 'on' : ''}`}
            onClick={() => setKind(k)}
          >
            {k}
          </button>
        ))}
      </div>
      <div className="card stream">
        {list.length === 0 ? (
          <div className="row dim">No activity yet.</div>
        ) : null}
        {list.map((event) => (
          <div className="row" key={event.id}>
            <span className="mono dim">{clock(event.ts)}</span>
            <Badge
              tone={
                event.type === 'incident'
                  ? 'bad'
                  : event.type === 'verify'
                    ? 'ok'
                    : event.type === 'policy'
                      ? 'warn'
                      : ''
              }
            >
              {event.type}
            </Badge>
            <span className="stream-text">{cut(event.title, 260)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ settings */

export function SettingsTab() {
  const { project, state, resetEvents, toast, backend } = useProjectContext()
  const navigate = useNavigate()
  const links = useServiceLinks()
  const step = useStepModeMutation()
  const agentReset = useResetMutation()
  const chaosReset = useChaosResetMutation()
  const [name, setName] = useState(project.name)
  const [url, setUrl] = useState(project.url)
  const rules = state ? Object.entries(state.policy_rules) : []
  const resetting = agentReset.isPending || chaosReset.isPending

  const save = () => {
    if (!name.trim()) return
    updateProject(project.id, { name: name.trim(), url: url.trim() })
    toast('Saved')
  }

  const reset = async () => {
    if (
      !window.confirm(
        'Reset the test environment? This heals the demo service and clears orders and incident history.',
      )
    )
      return
    try {
      await chaosReset.mutateAsync()
      await agentReset.mutateAsync()
      resetEvents()
      toast('Environment reset')
    } catch {
      toast('Reset failed')
    }
  }

  const remove = () => {
    if (
      !window.confirm(
        `Remove ${project.name}? Its setup is forgotten; the running service is not touched.`,
      )
    )
      return
    removeProject(project.id)
    navigate('/projects')
  }

  return (
    <div className="stack gap settings">
      {backend.supportsLocalEdit ? (
        <section className="card">
          <div className="card-h">General</div>
          <div className="card-b stack">
            <label className="field">
              <span>Name</span>
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Service URL</span>
              <input
                className="input"
                placeholder={links.shop_url}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
            <div>
              <button className="btn primary sm" onClick={save}>
                Save
              </button>
            </div>
          </div>
        </section>
      ) : null}

      <section className="card">
        <div className="card-h">Agent</div>
        <div className="card-b stack">
          <div className="setting">
            <div>
              <b>Autonomy</b>
              <p className="dim">How much the agent may change on its own.</p>
            </div>
            <ModeSwitch state={state} />
          </div>
          {backend.supportsStepThrough ? (
            <div className="setting">
              <div>
                <b>Step-through</b>
                <p className="dim">
                  Pause before every tool call and wait for you.
                </p>
              </div>
              <button
                className={`switch ${state?.step_through ? 'on' : ''}`}
                role="switch"
                aria-checked={Boolean(state?.step_through)}
                aria-label="Step-through"
                disabled={!state || step.isPending}
                onClick={() => step.mutate(!state?.step_through)}
              />
            </div>
          ) : null}
          <div className="setting">
            <div>
              <b>Model</b>
              <p className="dim mono">
                {state
                  ? `${state.llm} · ${state.llm_ok ? 'ready' : state.llm_ok === false ? 'error' : 'checking'}`
                  : '–'}
              </p>
            </div>
          </div>
          <details className="raw">
            <summary>Safety rules the agent cannot bypass</summary>
            <div className="rules">
              {rules.map(([id, text]) => (
                <div className="rule" key={id}>
                  <span className="mono">{id}</span>
                  <span className="dim">{text}</span>
                </div>
              ))}
            </div>
          </details>
        </div>
      </section>

      {backend.settingsPanel}

      {backend.supportsTestEnvironment ? (
        <section className="card">
          <div className="card-h">Test environment</div>
          <div className="card-b stack">
            <div className="setting">
              <div>
                <b>Inject a failure</b>
                <p className="dim">
                  Break the demo service from outside, the way real failures
                  happen.
                </p>
              </div>
              <a
                className="btn sm"
                href={links.chaos_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                Chaos console ↗
              </a>
            </div>
            <div className="setting">
              <div>
                <b>Reset environment</b>
                <p className="dim">
                  Heal the demo service and clear orders and history.
                </p>
              </div>
              <button
                className="btn sm"
                disabled={resetting}
                onClick={() => void reset()}
              >
                {resetting ? 'Resetting…' : 'Reset'}
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {backend.supportsLocalEdit ? (
        <section className="card danger">
          <div className="card-h">Danger zone</div>
          <div className="card-b">
            <div className="setting">
              <div>
                <b>Remove project</b>
                <p className="dim">Forgets this project and its setup.</p>
              </div>
              <button className="btn sm bad" onClick={remove}>
                Remove
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  )
}
