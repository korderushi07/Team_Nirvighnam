import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { projectApi, saveProjectToken } from '../lib/api'
import type { AgentMode, ManagedProject } from '../types/api'
import { ErrorState, LoadingState } from './kit'
import { CheckError, HealthDetails } from './ManagedProject'
import { Frame } from './shell'
import { rememberBackendProject } from './store'
import { Icon, Spinner } from './ui'
import { managedStateKey } from './workspace'

/** "db.ok = true" lines -> {"db.ok": true}. Values: true/false, numbers, otherwise text. */
function parseJsonChecks(text: string): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {}
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const at = line.indexOf('=')
    if (at < 1) throw new Error(`JSON check "${line}" must look like path = value`)
    const key = line.slice(0, at).trim()
    const value = line
      .slice(at + 1)
      .trim()
      .replace(/^["']|["']$/g, '')
    out[key] =
      value === 'true'
        ? true
        : value === 'false'
          ? false
          : value !== '' && !Number.isNaN(Number(value))
            ? Number(value)
            : value
  }
  return out
}

const STEPS = [
  ['Repository', 'Name and GitHub source'],
  ['Infrastructure', 'Health rules and Docker connector'],
  ['Permissions', 'Monitoring and healing'],
] as const

const GITHUB_RE = /^https:\/\/(www\.)?github\.com\/[\w.-]+\/[\w.-]+\/?$/i

function Stepper({ step, done }: { step: number; done: boolean[] }) {
  return (
    <div className="wiz-progress">
      <ol className="wiz-steps">
        {STEPS.map(([title, sub], i) => (
          <li key={title} className={i === step ? 'on' : done[i] ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
            <span className="wiz-n">{done[i] && i !== step ? <Icon.Check size={13} /> : i + 1}</span>
            <span className="wiz-t">
              <b>{title}</b>
              <span className="dim hide-sm">{sub}</span>
            </span>
          </li>
        ))}
      </ol>
      <div className="wiz-bar">
        <i style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
      </div>
    </div>
  )
}

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string
  hint?: ReactNode
  error?: string
  children: ReactNode
}) {
  return (
    <label className={`field ${error ? 'invalid' : ''}`}>
      <span>{label}</span>
      {children}
      {error ? <small className="err">{error}</small> : hint ? <small className="dim">{hint}</small> : null}
    </label>
  )
}

/* ------------------------------------------------------------------ connection checklist */

type RunState = 'idle' | 'running' | 'ok' | 'fail'

function ConnectionRow({
  title,
  state,
  detail,
  onRetry,
  disabled,
}: {
  title: string
  state: RunState
  detail: ReactNode
  onRetry: () => void
  disabled?: boolean
}) {
  return (
    <div className={`conn ${state}`}>
      <span className="conn-ic">
        {state === 'running' ? (
          <Spinner />
        ) : state === 'ok' ? (
          <Icon.Check size={14} />
        ) : state === 'fail' ? (
          <Icon.Cross size={14} />
        ) : (
          <span className="conn-dot" />
        )}
      </span>
      <div className="conn-t">
        <b>{title}</b>
        <span className="dim">{detail}</span>
      </div>
      <button className="btn sm ghost" onClick={onRetry} disabled={disabled || state === 'running'}>
        {state === 'idle' ? 'Run' : 'Retry'}
      </button>
    </div>
  )
}

function useConnection(id: string, project: ManagedProject | undefined) {
  const client = useQueryClient()
  const [running, setRunning] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ['managed-project', id] })
    await client.invalidateQueries({ queryKey: managedStateKey(id) })
  }
  const steps: Record<string, () => Promise<unknown>> = {
    github: () => projectApi.verifyGitHub(id),
    connector: () => projectApi.testConnector(id),
    discover: () => projectApi.discover(id),
    health: () => projectApi.check(id),
  }
  async function run(key: string): Promise<boolean> {
    setRunning(key)
    setErrors((e) => ({ ...e, [key]: '' }))
    try {
      const result = await steps[key]()
      await refresh()
      if (key === 'health' && !(result as { healthy?: boolean }).healthy) {
        setErrors((e) => ({ ...e, health: 'The live Docker or HTTP health checks did not pass.' }))
        return false
      }
      return true
    } catch (reason) {
      setErrors((e) => ({ ...e, [key]: reason instanceof Error ? reason.message : 'Failed' }))
      return false
    } finally {
      setRunning(null)
    }
  }
  async function runAll() {
    for (const key of ['github', 'connector', 'discover', 'health']) {
      const ok = await run(key)
      if (!ok && key !== 'github' && key !== 'health') break
    }
  }
  const state = (key: string, ok: boolean, touched: boolean): RunState =>
    running === key ? 'running' : ok ? 'ok' : errors[key] || touched ? 'fail' : 'idle'
  const p = project
  return {
    run,
    runAll,
    running,
    errors,
    github: state('github', p?.github.status === 'verified', Boolean(p?.github.checked_at)),
    connector: state('connector', p?.connector.status === 'connected', Boolean(p?.connector.checked_at)),
    discover: state('discover', Boolean(p?.discovered_services.length), false),
    health: state('health', p?.latest_health?.healthy === true, Boolean(p?.latest_health)),
  }
}

/* ------------------------------------------------------------------ the wizard */

export function NewProject() {
  return <ProjectWizard />
}

/** /p/:id/setup for a registered project: resumes the wizard with the project already created. */
export function ManagedProjectSetup() {
  const { id = '' } = useParams()
  const query = useQuery({
    queryKey: ['managed-project', id],
    queryFn: () => projectApi.get(id),
    enabled: Boolean(id),
  })
  if (query.isLoading)
    return (
      <Frame crumbs={[{ label: 'Projects', to: '/projects' }, { label: id }, { label: 'Setup' }]}>
        <LoadingState label="Loading project…" />
      </Frame>
    )
  if (query.isError || !query.data)
    return (
      <Frame crumbs={[{ label: 'Projects', to: '/projects' }, { label: id }, { label: 'Setup' }]}>
        <CheckError message={query.error?.message ?? 'Project not found'} />
      </Frame>
    )
  return <ProjectWizard existing={query.data} />
}

function ProjectWizard({ existing }: { existing?: ManagedProject }) {
  const navigate = useNavigate()
  const location = useLocation()
  const client = useQueryClient()
  const id = existing?.project_id ?? ''
  const project = useQuery({
    queryKey: ['managed-project', id],
    queryFn: () => projectApi.get(id),
    enabled: Boolean(id),
    initialData: existing,
  }).data
  const conn = useConnection(id, project)
  const ready =
    project?.github.status === 'verified' &&
    project.connector.status === 'connected' &&
    project.discovered_services.length > 0 &&
    project.latest_health?.healthy === true

  const [step, setStep] = useState(existing ? (ready ? 2 : 1) : 0)
  const [touched, setTouched] = useState(false)
  const [name, setName] = useState(existing?.project_name ?? '')
  const [repository, setRepository] = useState(existing?.github_repository ?? '')
  const firstService = existing ? Object.keys(existing.health_endpoints)[0] : undefined
  const [service, setService] = useState(firstService ?? 'app')
  const [healthUrl, setHealthUrl] = useState(
    (firstService && existing?.health_endpoints[firstService]) || 'http://host.docker.internal:3000/health',
  )
  const savedCheck = firstService ? existing?.health_checks?.[firstService] : undefined
  const [expectStatus, setExpectStatus] = useState(String(savedCheck?.expect_status ?? 200))
  const [expectText, setExpectText] = useState(savedCheck?.expect_text ?? '')
  const [jsonChecks, setJsonChecks] = useState(
    savedCheck ? Object.entries(savedCheck.expect_json ?? {}).map(([k, v]) => `${k} = ${String(v)}`).join('\n') : '',
  )
  const [error, setError] = useState('')
  const [sessionOnly, setSessionOnly] = useState(false)

  const [whitelist, setWhitelist] = useState<string[]>(existing?.service_whitelist ?? [])
  const [restart, setRestart] = useState(existing?.healing_permissions.restart_service ?? false)
  const [mode, setMode] = useState<AgentMode>(existing?.mode ?? 'shadow')
  const [confirmAutonomous, setConfirmAutonomous] = useState(false)

  const autorun = useRef(false)
  useEffect(() => {
    if (existing && (location.state as { autorun?: boolean } | null)?.autorun && !autorun.current) {
      autorun.current = true
      void conn.runAll()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing])

  /* validation */
  const v1 = {
    name: !name.trim() ? 'Enter a project name.' : name.trim().length > 60 ? 'Keep the name under 60 characters.' : '',
    repository: !repository.trim()
      ? 'Enter the GitHub repository URL.'
      : !GITHUB_RE.test(repository.trim())
        ? 'Use the form https://github.com/owner/repository'
        : '',
  }
  let jsonError = ''
  try {
    parseJsonChecks(jsonChecks)
  } catch (e) {
    jsonError = e instanceof Error ? e.message : 'Invalid JSON check'
  }
  const statusNum = Number(expectStatus)
  const v2 = {
    service: !/^[A-Za-z0-9_.-]+$/.test(service.trim()) ? 'Use letters, numbers, dots, dashes or underscores.' : '',
    healthUrl: !/^https?:\/\/[^\s]+$/i.test(healthUrl.trim()) ? 'Enter an http(s) URL the agent can reach.' : '',
    expectStatus: !Number.isInteger(statusNum) || statusNum < 100 || statusNum > 599 ? 'Use an HTTP status between 100 and 599.' : '',
    jsonChecks: jsonError,
  }
  const step1Valid = !v1.name && !v1.repository
  const step2Valid = !Object.values(v2).some(Boolean)
  const show = (msg: string) => (touched ? msg : '')

  const create = useMutation({
    mutationFn: async () => {
      const serviceName = service.trim() || 'app'
      const created = await projectApi.create({
        project_name: name.trim(),
        github_repository: repository.trim(),
        project_type: 'generic_http',
        deployment_type: 'docker-compose',
        health_endpoints: { [serviceName]: healthUrl.trim() },
        health_checks: {
          [serviceName]: {
            expect_status: statusNum || 200,
            expect_json: parseJsonChecks(jsonChecks),
            expect_text: expectText.trim() || null,
          },
        },
      })
      setSessionOnly(!saveProjectToken(created.project.project_id, created.project_token))
      rememberBackendProject(created.project)
      return created
    },
    onSuccess: (created) => {
      void client.invalidateQueries({ queryKey: ['managed-projects'] })
      navigate(`/p/${created.project.project_id}/setup`, { replace: true, state: { autorun: true } })
    },
    onError: (reason) => setError(reason instanceof Error ? reason.message : 'Could not create the project.'),
  })

  const save = useMutation({
    mutationFn: () =>
      projectApi.permissions(id, {
        service_whitelist: whitelist,
        healing_permissions: { restart_service: restart },
        mode,
        confirm_autonomous: confirmAutonomous,
      }),
    onSuccess: async (updated) => {
      rememberBackendProject(updated)
      await client.invalidateQueries({ queryKey: managedStateKey(id) })
      await client.invalidateQueries({ queryKey: ['managed-projects'] })
      navigate(`/p/${id}`)
    },
    onError: (reason) => setError(reason.message),
  })

  const done = [Boolean(existing) || (step > 0 && step1Valid), Boolean(ready), false]
  const crumbs = existing
    ? [{ label: 'Projects', to: '/projects' }, { label: existing.project_name, to: `/p/${id}` }, { label: 'Setup' }]
    : [{ label: 'Projects', to: '/projects' }, { label: 'New project' }]

  return (
    <Frame crumbs={crumbs}>
      <div className="wizard">
        <div className="wiz-head">
          <h1>{existing ? `Set up ${existing.project_name}` : 'Create a project'}</h1>
          <p className="dim">
            Register a Docker Compose service. Nirvighnam monitors it through a local Docker connector and only heals what you allow.
          </p>
        </div>
        <Stepper step={step} done={done} />
        {error ? (
          <div className="callout bad" role="alert">
            {error}
          </div>
        ) : null}
        {sessionOnly ? (
          <p className="dim small">
            Browser storage is unavailable: the project token is kept in this tab only.
          </p>
        ) : null}

        {step === 0 ? (
          <section className="wiz-card">
            <h2>Repository details</h2>
            <Field label="Project name" error={show(v1.name)}>
              <input
                className="input"
                autoFocus
                placeholder="my-service"
                value={name}
                disabled={Boolean(existing)}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field
              label="GitHub repository"
              error={show(v1.repository)}
              hint="Only public repository metadata is checked. GitHub access does not grant infrastructure access."
            >
              <input
                className="input"
                type="url"
                placeholder="https://github.com/owner/repository"
                value={repository}
                disabled={Boolean(existing)}
                onChange={(e) => setRepository(e.target.value)}
              />
            </Field>
            <div className="profile">
              <Icon.Box size={18} />
              <div>
                <b>Deployment profile</b>
                <p className="dim">Docker Compose on this machine · any language · any database</p>
              </div>
            </div>
            <div className="actions">
              <Link to="/projects" className="btn ghost">
                Cancel
              </Link>
              <button
                className="btn primary"
                onClick={() => {
                  setTouched(true)
                  if (step1Valid) {
                    setTouched(false)
                    setStep(1)
                  }
                }}
              >
                Continue <Icon.Arrow size={14} />
              </button>
            </div>
          </section>
        ) : null}

        {step === 1 ? (
          <section className="wiz-card">
            <h2>Infrastructure and connector</h2>
            <div className="grid-form">
              <Field
                label="Service name"
                error={show(v2.service)}
                hint={
                  <>
                    Must match the <code>com.nirvighnam.service_name</code> label on the container.
                  </>
                }
              >
                <input className="input" value={service} disabled={Boolean(existing)} onChange={(e) => setService(e.target.value)} />
              </Field>
              <Field label="Expected HTTP status" error={show(v2.expectStatus)}>
                <input className="input" inputMode="numeric" value={expectStatus} disabled={Boolean(existing)} onChange={(e) => setExpectStatus(e.target.value)} />
              </Field>
            </div>
            <Field
              label="Health URL"
              error={show(v2.healthUrl)}
              hint="Reachable from the agent container, e.g. the host port published by Compose. Nirvighnam’s own services, localhost and cloud metadata addresses are blocked."
            >
              <input className="input" type="url" value={healthUrl} disabled={Boolean(existing)} onChange={(e) => setHealthUrl(e.target.value)} />
            </Field>
            <div className="grid-form">
              <Field label="Response must contain (optional)">
                <input className="input" placeholder="ok" value={expectText} disabled={Boolean(existing)} onChange={(e) => setExpectText(e.target.value)} />
              </Field>
              <Field label="JSON checks (optional)" error={show(v2.jsonChecks)} hint="One per line: dotted.path = value">
                <textarea
                  className="input"
                  rows={3}
                  placeholder={'status = ok\ndatabase.status = ok'}
                  value={jsonChecks}
                  disabled={Boolean(existing)}
                  onChange={(e) => setJsonChecks(e.target.value)}
                />
              </Field>
            </div>
            {existing ? (
              <p className="dim small">Health rules are fixed once the project is created. Create a new project to change them.</p>
            ) : null}

            {existing ? (
              <div className="conn-list">
                <div className="conn-head">
                  <b>Connection status</b>
                  <button className="btn sm" disabled={Boolean(conn.running)} onClick={() => void conn.runAll()}>
                    <Icon.Refresh size={14} /> Run all checks
                  </button>
                </div>
                <ConnectionRow
                  title="GitHub repository"
                  state={conn.github}
                  onRetry={() => void conn.run('github')}
                  detail={
                    conn.errors.github ||
                    (project?.github.status === 'verified'
                      ? `${project.github.full_name ?? project.github_repository} · branch ${project.github.branch ?? '?'}`
                      : `Status: ${project?.github.status ?? 'unknown'}`)
                  }
                />
                <ConnectionRow
                  title="Local Docker Engine"
                  state={conn.connector}
                  onRetry={() => void conn.run('connector')}
                  detail={
                    conn.errors.connector ||
                    (project?.connector.status === 'connected'
                      ? `Engine ${project.connector.engine_version ?? ''} · ${project.connector_id}`
                      : project?.connector.error || `Status: ${project?.connector.status ?? 'unknown'}`)
                  }
                />
                <ConnectionRow
                  title="Service discovery"
                  state={conn.discover}
                  disabled={project?.connector.status !== 'connected'}
                  onRetry={() => void conn.run('discover')}
                  detail={
                    conn.errors.discover ||
                    (project?.discovered_services.length ? (
                      project.discovered_services.map((s) => `${s.service} (${s.state})`).join(', ')
                    ) : (
                      <>
                        No container labelled <code>com.nirvighnam.project_id={id}</code> yet
                      </>
                    ))
                  }
                />
                <ConnectionRow
                  title="Live health check"
                  state={conn.health}
                  disabled={!project?.discovered_services.length}
                  onRetry={() => void conn.run('health')}
                  detail={
                    conn.errors.health ||
                    (project?.latest_health
                      ? project.latest_health.healthy
                        ? 'All health rules pass'
                        : 'Health rules are failing'
                      : 'Not run yet')
                  }
                />
                {!project?.discovered_services.length && project?.connector.status === 'connected' ? (
                  <div className="callout">
                    <b>No labelled container found.</b>
                    <p className="dim">
                      In the project’s Compose file set <code>NIRVIGHNAM_PROJECT_ID={id}</code> (or the{' '}
                      <code>com.nirvighnam.project_id</code> label), run <code>docker compose up -d</code>, then retry discovery.
                    </p>
                  </div>
                ) : null}
                {project?.latest_health && !project.latest_health.healthy ? (
                  <details className="raw">
                    <summary>Health check details</summary>
                    <HealthDetails health={project.latest_health} />
                  </details>
                ) : null}
              </div>
            ) : (
              <div className="callout info">
                <b>What happens next</b>
                <p className="dim">
                  Creating the project issues a project-scoped token, then verifies the repository, tests the local Docker
                  connector, discovers labelled containers and runs a live health check.
                </p>
              </div>
            )}

            <div className="actions">
              {!existing ? (
                <button className="btn ghost" onClick={() => setStep(0)}>
                  Back
                </button>
              ) : null}
              {existing ? (
                <button className="btn primary" disabled={!ready} onClick={() => setStep(2)} title={ready ? '' : 'All connection checks must pass'}>
                  Continue <Icon.Arrow size={14} />
                </button>
              ) : (
                <button
                  className="btn primary"
                  disabled={create.isPending}
                  onClick={() => {
                    setTouched(true)
                    setError('')
                    if (step2Valid) create.mutate()
                  }}
                >
                  {create.isPending ? 'Creating…' : 'Create and connect'}
                </button>
              )}
            </div>
          </section>
        ) : null}

        {step === 2 && project ? (
          <section className="wiz-card">
            <h2>Monitoring and healing permissions</h2>
            <p className="dim">
              Monitoring starts as soon as you finish. Healing stays off until you allow a discovered service and the restart
              permission.
            </p>
            <fieldset className="perm-list">
              <legend>Services the agent may restart</legend>
              {project.discovered_services.map((s) => (
                <label className="perm" key={s.service}>
                  <input
                    type="checkbox"
                    checked={whitelist.includes(s.service)}
                    onChange={(e) =>
                      setWhitelist((cur) => (e.target.checked ? [...cur, s.service] : cur.filter((x) => x !== s.service)))
                    }
                  />
                  <span>
                    <b>{s.service}</b> <span className="mono dim">{s.container_name ?? s.container_id}</span>
                  </span>
                  <span className={`tag ${s.state === 'running' ? 'ok' : ''}`}>{s.state}</span>
                </label>
              ))}
            </fieldset>
            <label className="perm">
              <input type="checkbox" checked={restart} onChange={(e) => setRestart(e.target.checked)} />
              <span>
                Enable <code>restart_service</code> for the allowed services
              </span>
            </label>
            {restart && !whitelist.length ? <small className="err">Allow at least one service to enable restarts.</small> : null}
            <div className="modes-pick" role="radiogroup" aria-label="Starting mode">
              {(
                [
                  ['shadow', 'Shadow', 'Propose only. Never changes anything.'],
                  ['approval', 'Approval', 'Every restart waits for an operator.'],
                  ['autonomous', 'Autonomous', 'Safe restarts run on their own.'],
                ] as Array<[AgentMode, string, string]>
              ).map(([id_, label, text]) => (
                <button
                  key={id_}
                  role="radio"
                  aria-checked={mode === id_}
                  className={`mode-pick ${mode === id_ ? 'on' : ''}`}
                  onClick={() => setMode(id_)}
                >
                  <b>{label}</b>
                  <span className="dim">{text}</span>
                </button>
              ))}
            </div>
            {mode === 'autonomous' && restart ? (
              <label className="perm warn">
                <input type="checkbox" checked={confirmAutonomous} onChange={(e) => setConfirmAutonomous(e.target.checked)} />
                <span>I authorize autonomous restart of the selected container(s).</span>
              </label>
            ) : null}
            <div className="callout">
              <b>Never available to the project agent</b>
              <p className="dim">Shell access, arbitrary Docker commands, database writes or deletes, and containers outside this project.</p>
            </div>
            <div className="actions">
              <button className="btn ghost" onClick={() => setStep(1)}>
                Back
              </button>
              <button
                className="btn primary"
                disabled={save.isPending || (restart && !whitelist.length) || (mode === 'autonomous' && restart && !confirmAutonomous)}
                onClick={() => {
                  setError('')
                  save.mutate()
                }}
              >
                {save.isPending ? 'Saving…' : 'Finish setup'}
              </button>
            </div>
          </section>
        ) : null}
        {step === 2 && !project ? <ErrorState message="Project data is not loaded yet." /> : null}
      </div>
    </Frame>
  )
}
