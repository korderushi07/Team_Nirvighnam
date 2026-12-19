import { useState } from 'react'
import type { ReactNode } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { projectApi } from '../lib/api'
import { useAgentModeMutation, useAgentState } from '../hooks/useAgent'
import type { AgentMode, AgentState } from '../types/api'
import { useServiceLinks } from './config'
import type { Tone } from './incident'
import { updateProject, useProject } from './store'
import { Icon, Spinner } from './ui'
import { Frame } from './shell'
import { ManagedProjectSetup } from './NewProject'

type CheckState = 'pending' | 'ok' | 'warn' | 'fail'
type Check = { id: string; title: string; state: CheckState; detail: string }

function runChecks(
  state: AgentState | undefined,
  failed: boolean,
  loading: boolean,
): Check[] {
  if (failed) {
    return [
      {
        id: 'agent',
        title: 'Agent API',
        state: 'fail',
        detail: 'Cannot reach the agent. Is the agent container running?',
      },
    ]
  }
  if (loading || !state) {
    return [
      {
        id: 'agent',
        title: 'Agent API',
        state: 'pending',
        detail: 'Connecting…',
      },
    ]
  }
  const checks: Check[] = [
    { id: 'agent', title: 'Agent API', state: 'ok', detail: 'Connected' },
  ]

  checks.push(
    state.llm_provider === 'mock'
      ? {
          id: 'llm',
          title: 'AI model',
          state: 'warn',
          detail: 'Mock model (not real AI)',
        }
      : state.llm_ok === true
        ? { id: 'llm', title: 'AI model', state: 'ok', detail: state.llm }
        : state.llm_ok === false
          ? {
              id: 'llm',
              title: 'AI model',
              state: 'fail',
              detail: state.llm_error ?? 'Model check failed',
            }
          : {
              id: 'llm',
              title: 'AI model',
              state: 'pending',
              detail: 'Checking…',
            },
  )

  const containers = state.containers
  if ('error' in containers) {
    checks.push({
      id: 'svc',
      title: 'Services',
      state: 'warn',
      detail: 'Status unavailable',
    })
  } else {
    const all = Object.values(containers)
    const up = all.filter((c) => c.state === 'running').length
    checks.push({
      id: 'svc',
      title: 'Services',
      state: up === all.length ? 'ok' : 'warn',
      detail: `${up} of ${all.length} running`,
    })
  }

  const last = state.canary.at(-1)
  checks.push(
    !last
      ? {
          id: 'journey',
          title: 'Customer journey',
          state: 'pending',
          detail: 'Waiting for first check…',
        }
      : last.ok
        ? {
            id: 'journey',
            title: 'Customer journey',
            state: 'ok',
            detail: 'Booking works end to end',
          }
        : {
            id: 'journey',
            title: 'Customer journey',
            state: 'warn',
            detail: last.error ?? 'Last check failed',
          },
  )
  return checks
}

const MODES: Array<{
  id: AgentMode
  title: string
  text: string
  tag?: string
}> = [
  {
    id: 'shadow',
    title: 'Observe',
    text: 'Investigates and reports. Never changes anything.',
  },
  {
    id: 'approval',
    title: 'Ask first',
    text: 'Proposes a fix and waits for your approval.',
  },
  {
    id: 'autonomous',
    title: 'Autopilot',
    text: 'Applies safe, reversible fixes by itself. Risky ones still ask.',
    tag: 'Recommended',
  },
]

const STEPS = ['Connect', 'Autonomy', 'Launch']

function Stepper({ step }: { step: number }) {
  return (
    <ol className="stepper">
      {STEPS.map((label, index) => (
        <li
          key={label}
          className={index === step ? 'on' : index < step ? 'done' : ''}
        >
          <span className="stepper-n">
            {index < step ? <Icon.Check size={12} /> : index + 1}
          </span>
          {label}
        </li>
      ))}
    </ol>
  )
}

const stateTone: Record<CheckState, Tone> = {
  pending: '',
  ok: 'ok',
  warn: 'warn',
  fail: 'bad',
}

function CheckRow({ check, index }: { check: Check; index: number }) {
  let mark: ReactNode = <Spinner />
  if (check.state === 'ok') mark = <Icon.Check size={14} />
  if (check.state === 'warn') mark = <span className="bang">!</span>
  if (check.state === 'fail') mark = <Icon.Cross size={14} />
  return (
    <div className="check rise" style={{ animationDelay: `${index * 90}ms` }}>
      <span className={`check-mark ${stateTone[check.state]}`}>{mark}</span>
      <b>{check.title}</b>
      <span className="dim check-detail">{check.detail}</span>
    </div>
  )
}

export function Setup() {
  const { id } = useParams()
  const cached = useProject(id)
  const projects = useQuery({
    queryKey: ['managed-projects'],
    queryFn: projectApi.list,
    enabled: !cached?.backendManaged,
  })
  const isManaged =
    cached?.backendManaged ||
    projects.data?.some(
      (project) =>
        project.project_id === id &&
        project.project_type !== 'ticketnest_legacy',
    )
  if (!cached && projects.isLoading) {
    return (
      <Frame
        crumbs={[{ label: 'Projects', to: '/projects' }, { label: 'Setup' }]}
      >
        <div className="card pad">Loading project setup…</div>
      </Frame>
    )
  }
  return isManaged ? <ManagedProjectSetup /> : <LegacySetup />
}

function LegacySetup() {
  const { id } = useParams()
  const project = useProject(id)
  const navigate = useNavigate()
  const links = useServiceLinks()
  const state = useAgentState()
  const setMode = useAgentModeMutation()
  const [step, setStep] = useState(0)
  const [mode, setModeChoice] = useState<AgentMode>('autonomous')
  const [error, setError] = useState('')

  if (!project) return <Navigate to="/projects" replace />

  const checks = runChecks(state.data, state.isError, state.isLoading)
  const connected = checks[0].state === 'ok'
  const hasFail = checks.some((check) => check.state === 'fail')

  async function launch() {
    if (!project) return
    setError('')
    try {
      await setMode.mutateAsync(mode)
      updateProject(project.id, { mode, setupDone: true })
      navigate(`/p/${project.id}`)
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Could not apply the agent mode.',
      )
    }
  }

  return (
    <Frame
      crumbs={[
        { label: 'Projects', to: '/projects' },
        { label: project.name },
        { label: 'Setup' },
      ]}
    >
      <div className="narrow">
        <Stepper step={step} />

        {step === 0 ? (
          <section className="rise">
            <h1>Connect {project.name}</h1>
            <p className="dim">
              Checking that the agent can see and test your service.
            </p>
            <div className="card checks">
              {checks.map((check, index) => (
                <CheckRow check={check} index={index} key={check.id} />
              ))}
            </div>
            <div className="actions">
              <button
                className="btn ghost"
                onClick={() => void state.refetch()}
              >
                Re-run checks
              </button>
              <button
                className="btn primary"
                disabled={!connected}
                onClick={() => setStep(1)}
              >
                Continue
              </button>
            </div>
            {hasFail ? (
              <p className="err">
                Fix the failing check, then re-run. You can continue once the
                agent is connected.
              </p>
            ) : null}
          </section>
        ) : null}

        {step === 1 ? (
          <section className="rise">
            <h1>How much can it do?</h1>
            <p className="dim">
              You can change this any time in project settings.
            </p>
            <div className="modes">
              {MODES.map((option) => (
                <button
                  key={option.id}
                  className={`mode ${mode === option.id ? 'on' : ''}`}
                  onClick={() => setModeChoice(option.id)}
                  aria-pressed={mode === option.id}
                >
                  <span className="mode-head">
                    <b>{option.title}</b>
                    {option.tag ? (
                      <span className="badge info">{option.tag}</span>
                    ) : null}
                  </span>
                  <span className="dim">{option.text}</span>
                </button>
              ))}
            </div>
            <div className="actions">
              <button className="btn ghost" onClick={() => setStep(0)}>
                Back
              </button>
              <button className="btn primary" onClick={() => setStep(2)}>
                Continue
              </button>
            </div>
          </section>
        ) : null}

        {step === 2 ? (
          <section className="rise">
            <h1>Ready to launch</h1>
            <p className="dim">The agent starts watching right away.</p>
            <div className="card">
              <div className="row">
                <span className="dim">Project</span>
                <b>{project.name}</b>
              </div>
              <div className="row">
                <span className="dim">Service</span>
                <span className="mono">{project.url || links.shop_url}</span>
              </div>
              <div className="row">
                <span className="dim">Autonomy</span>
                <b>{MODES.find((option) => option.id === mode)?.title}</b>
              </div>
              <div className="row">
                <span className="dim">Checks</span>
                <b>
                  {checks.filter((check) => check.state === 'ok').length} of{' '}
                  {checks.length} passing
                </b>
              </div>
            </div>
            {error ? <p className="err">{error}</p> : null}
            <div className="actions">
              <button className="btn ghost" onClick={() => setStep(1)}>
                Back
              </button>
              <button
                className="btn primary"
                disabled={setMode.isPending}
                onClick={() => void launch()}
              >
                {setMode.isPending ? 'Launching…' : 'Launch project'}
              </button>
            </div>
          </section>
        ) : null}
      </div>
    </Frame>
  )
}
