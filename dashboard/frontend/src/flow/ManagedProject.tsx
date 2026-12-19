import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { NavLink, useLocation, useNavigate, useParams } from 'react-router-dom'
import { projectApi, saveProjectToken } from '../lib/api'
import type {
  AgentMode,
  ManagedProject as ManagedProjectData,
  ProjectIncident,
  ProjectService,
} from '../types/api'
import { formatRelative } from '../lib/format'
import { Badge, Dot, Frame, Icon, Spinner } from './ui'

const STATE_KEY = (id: string) => ['managed-project-state', id]
const EVENTS_KEY = (id: string) => ['managed-project-events', id]

function time(value: number | null | undefined) {
  if (!value) return 'Not checked'
  return new Date(value * 1000).toLocaleString()
}

function lastVerified(incidents: ProjectIncident[]) {
  return incidents.find(
    (incident) => incident.verifier?.passed && incident.status === 'recovered',
  )
}

function LoadingCard() {
  return (
    <div className="card pad" role="status">
      <Spinner /> Loading project evidence…
    </div>
  )
}

function CheckError({ message }: { message: string }) {
  const missingProjectToken = message.includes('project-scoped token')
  const { id } = useParams()
  const client = useQueryClient()
  const [token, setToken] = useState('')
  function restore() {
    if (!id || !token.trim()) return
    saveProjectToken(id, token.trim())
    setToken('')
    void client.invalidateQueries()
  }
  return (
    <div className="callout bad" role="alert">
      <div className="callout-h">Project data unavailable</div>
      <p className="dim">{message}</p>
      {missingProjectToken ? (
        <div className="stack">
          <p className="dim">
            This browser does not hold this project&apos;s access token. It is
            kept per dashboard address, so localhost:5173 and localhost:8501
            are separate. Paste the token below. If it is lost, an admin can
            issue a new one with{' '}
            <code>docker exec tn-agent python project_token.py rotate {id}</code>
          </p>
          <div className="row">
            <input
              className="input"
              type="password"
              autoComplete="off"
              placeholder="Project token"
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
            <button
              className="btn sm"
              onClick={restore}
              disabled={!token.trim()}
            >
              Restore access
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function Services({
  projectId,
  services,
}: {
  projectId: string
  services: ProjectService[]
}) {
  return (
    <div className="card stack">
      <h3>Discovered containers</h3>
      {services.length === 0 ? (
        <p className="dim">
          No project-labelled containers were discovered. Start the target
          Compose service, then discover again.
        </p>
      ) : (
        services.map((service) => (
          <div className="row" key={service.service}>
            <Dot tone={service.state === 'running' ? 'ok' : 'bad'} />
            <b>{service.service}</b>
            <span className="mono dim">
              {service.container_name ?? service.container_id ?? 'container'}
            </span>
            <span className="grow" />
            <Badge tone={service.state === 'running' ? 'ok' : 'bad'}>
              {service.state}
            </Badge>
            <Badge
              tone={
                service.health === 'healthy'
                  ? 'ok'
                  : service.health === 'none'
                    ? 'warn'
                    : 'bad'
              }
            >
              health {service.health}
            </Badge>
            <span className="mono dim">{service.restarts ?? '–'} restarts</span>
            <LogsButton projectId={projectId} service={service.service} />
          </div>
        ))
      )}
    </div>
  )
}

function LogsButton({
  projectId,
  service,
}: {
  projectId: string
  service: string
}) {
  const [open, setOpen] = useState(false)
  const logs = useQuery({
    queryKey: ['managed-project-logs', projectId, service],
    queryFn: () => projectApi.logs(projectId, service),
    enabled: open,
    staleTime: 0,
  })
  return (
    <div>
      <button className="btn sm" onClick={() => setOpen((value) => !value)}>
        {open ? 'Hide logs' : 'Read logs'}
      </button>
      {open ? (
        <pre className="project-logs" aria-live="polite">
          {logs.isLoading
            ? 'Reading actual Docker logs…'
            : logs.isError
              ? 'Docker logs are unavailable.'
              : logs.data?.logs || '(No log lines returned)'}
        </pre>
      ) : null}
    </div>
  )
}

function HealthDetails({
  health,
}: {
  health: NonNullable<ManagedProjectData['latest_health']>
}) {
  return (
    <div className="stack">
      {health.services.map((service) => (
        <div className="card stack" key={service.service}>
          <div className="row">
            <Dot tone={service.healthy ? 'ok' : 'bad'} />
            <b>{service.service}</b>
            <span className="grow" />
            <Badge tone={service.healthy ? 'ok' : 'bad'}>
              {service.healthy ? 'Healthy' : 'Failing'}
            </Badge>
          </div>
          <div className="row">
            <span className="dim">Container</span>
            <span>{service.container.state}</span>
            <span className="dim">Docker health</span>
            <span>{service.container.health}</span>
            <span className="dim">Restarts</span>
            <span>{service.container.restarts ?? 'unavailable'}</span>
          </div>
          <div className="row">
            <span className="dim">HTTP</span>
            <span>
              {service.http.status_code ?? service.http.error ?? 'not checked'}
            </span>
            <span className="dim">Runtime</span>
            <span>
              {service.http.application?.runtime ??
                service.http.application?.framework ??
                'not reported'}
            </span>
            <span className="dim">Latency</span>
            <span>
              {service.http.latency_ms == null
                ? '–'
                : `${service.http.latency_ms} ms`}
            </span>
            <span className="dim">Database</span>
            <span>
              {service.http.database?.engine
                ? `${service.http.database.engine}: ${service.http.database.status}`
                : (service.http.database?.status ??
                  'not reported by health endpoint')}
            </span>
          </div>
          {service.http.problems?.length ? (
            <ul className="dim">
              {service.http.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}
    </div>
  )
}

function ProjectOverview({
  project,
  health,
  incidents,
  projectId,
}: {
  project: ManagedProjectData
  health: NonNullable<ManagedProjectData['latest_health']> | null
  incidents: ProjectIncident[]
  projectId: string
}) {
  const client = useQueryClient()
  const check = useMutation({
    mutationFn: () => projectApi.check(projectId),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: STATE_KEY(projectId) }),
  })
  const investigate = useMutation({
    mutationFn: () => projectApi.investigate(projectId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: STATE_KEY(projectId) })
      void client.invalidateQueries({ queryKey: EVENTS_KEY(projectId) })
    },
  })
  const approval = incidents.find(
    (item) =>
      item.status === 'investigating' && item.approval?.status === 'pending',
  )?.approval
  const decide = useMutation({
    mutationFn: (decision: 'approve' | 'deny') =>
      approval
        ? projectApi.approve(projectId, approval.id, decision)
        : Promise.reject(new Error('No approval is pending')),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: STATE_KEY(projectId) }),
  })
  const resetBreaker = useMutation({
    mutationFn: () => projectApi.resetBreaker(projectId),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: STATE_KEY(projectId) }),
  })
  const lastGood = [...(project.health_history ?? [])]
    .reverse()
    .find((item) => item.healthy)
  const verifiedIncident = lastVerified(incidents)
  const currentServices = project.discovered_services.map(
    (service) =>
      health?.services.find((item) => item.service === service.service)
        ?.container ?? service,
  )

  return (
    <div className="stack gap">
      <div className="toolbar">
        <div className="toolbar-l">
          <span className="dim">Project mode</span>
          <Badge>{project.mode}</Badge>
        </div>
        <button
          className="btn"
          disabled={check.isPending}
          onClick={() => check.mutate()}
        >
          {check.isPending ? 'Checking…' : 'Check now'}
        </button>
        <button
          className="btn primary"
          disabled={investigate.isPending}
          onClick={() => investigate.mutate()}
        >
          {investigate.isPending ? 'Starting…' : 'Investigate now'}
        </button>
      </div>
      {project.restart_breaker?.tripped ? (
        <div className="callout bad" role="alert">
          <div className="callout-h">Automatic restarts are paused</div>
          <p className="dim">
            {project.restart_breaker.reason}. Nirvighnam will not restart
            anything in this project, or open new incidents automatically,
            until you fix the root cause and reset the breaker.
          </p>
          <button
            className="btn sm"
            disabled={resetBreaker.isPending}
            onClick={() => resetBreaker.mutate()}
          >
            {resetBreaker.isPending ? 'Resetting…' : 'Reset circuit breaker'}
          </button>
        </div>
      ) : null}
      {check.isError ? <CheckError message={check.error.message} /> : null}
      {investigate.isError ? (
        <CheckError message={investigate.error.message} />
      ) : null}
      <div className="cards">
        <div className="card stack">
          <h3>Connection evidence</h3>
          <div className="row">
            <span className="dim">Repository</span>
            <a
              className="link"
              href={project.github.html_url ?? project.github_repository}
              target="_blank"
              rel="noreferrer"
            >
              {project.github.full_name ?? project.github_repository}
            </a>
          </div>
          <div className="row">
            <span className="dim">Branch</span>
            <span>{project.github.branch ?? 'Not verified'}</span>
          </div>
          <div className="row">
            <span className="dim">Docker Engine</span>
            <span>
              {project.connector.engine_version ?? project.connector.status}
            </span>
          </div>
          <div className="row">
            <span className="dim">Connector scope</span>
            <code>{project.connector_id}</code>
          </div>
          <div className="row">
            <span className="dim">Health endpoint</span>
            <code>
              {Object.values(project.health_endpoints).join(', ') ||
                'Not configured'}
            </code>
          </div>
        </div>
        <div className="card stack">
          <h3>Verified status</h3>
          <div className="row">
            <span>Connected</span>
            <Badge
              tone={project.connection_status === 'connected' ? 'ok' : 'bad'}
            >
              {project.connection_status}
            </Badge>
          </div>
          <div className="row">
            <span>Monitoring</span>
            <Badge
              tone={project.monitoring_status === 'monitoring' ? 'ok' : 'warn'}
            >
              {project.monitoring_status}
            </Badge>
          </div>
          <div className="row">
            <span>Healing enabled</span>
            <Badge
              tone={project.healing_permissions.restart_service ? 'warn' : ''}
            >
              {project.healing_permissions.restart_service
                ? 'restart_service'
                : 'No recovery permission'}
            </Badge>
          </div>
          <div className="row">
            <span>Verification passed</span>
            <Badge tone={verifiedIncident ? 'ok' : ''}>
              {verifiedIncident
                ? time(verifiedIncident.verifier?.checked_at)
                : 'No recovery verified yet'}
            </Badge>
          </div>
          <div className="row">
            <span className="dim">Last successful health check</span>
            <span>{time(lastGood?.checked_at)}</span>
          </div>
        </div>
      </div>
      {!health ? (
        <div className="card empty-card">
          <b>No health observations yet</b>
          <p className="dim">
            Run a check after the local Docker connector and service have been
            discovered.
          </p>
        </div>
      ) : (
        <div className="card stack">
          <div className="row">
            <h3>Generic application health</h3>
            <span className="grow" />
            <Badge tone={health.healthy ? 'ok' : 'bad'}>
              {health.healthy ? 'All checks passing' : 'Checks failing'}
            </Badge>
          </div>
          <HealthDetails health={health} />
          <span className="dim">Observed {time(health.checked_at)}</span>
        </div>
      )}
      <Services projectId={projectId} services={currentServices} />
      {approval ? (
        <div className="card stack" role="alert">
          <h3>Restart approval requested</h3>
          <p className="dim">
            Gemini proposed restarting the explicitly authorized service{' '}
            <code>{approval.service}</code>. Review the incident evidence before
            deciding.
          </p>
          <div className="actions">
            <button
              className="btn"
              disabled={decide.isPending}
              onClick={() => decide.mutate('deny')}
            >
              Deny
            </button>
            <button
              className="btn primary"
              disabled={decide.isPending}
              onClick={() => decide.mutate('approve')}
            >
              Approve restart
            </button>
          </div>
          {decide.isError ? (
            <p className="err">{decide.error.message}</p>
          ) : null}
        </div>
      ) : null}
      {incidents
        .filter((item) => item.status === 'investigating')
        .map((incident) => (
          <div className="card stack" key={incident.id}>
            <h3>Live incident · {incident.id}</h3>
            <p>{incident.trigger}</p>
            {incident.diagnosis ? (
              <p className="dim">
                Gemini diagnosis: {incident.diagnosis.root_cause}
              </p>
            ) : (
              <p className="dim">
                Collecting evidence for Gemini investigation…
              </p>
            )}
          </div>
        ))}
    </div>
  )
}

function IncidentView({ incidents }: { incidents: ProjectIncident[] }) {
  if (!incidents.length)
    return (
      <div className="card empty-card">
        <b>No project incidents</b>
        <p className="dim">
          Real container or HTTP health failures will appear here after
          monitoring is enabled.
        </p>
      </div>
    )
  return (
    <div className="stack gap">
      {incidents.map((incident) => (
        <article className="card stack" key={incident.id}>
          <div className="row">
            <b>{incident.id}</b>
            <Badge
              tone={
                incident.status === 'recovered'
                  ? 'ok'
                  : incident.status === 'investigating'
                    ? 'warn'
                    : 'bad'
              }
            >
              {incident.status}
            </Badge>
            <span className="grow" />
            <span className="dim">{formatRelative(incident.started)}</span>
          </div>
          <p>{incident.trigger}</p>
          {incident.diagnosis ? (
            <div className="stack">
              <h3>Gemini diagnosis</h3>
              <p>{incident.diagnosis.root_cause}</p>
              <p className="dim">
                Confidence: {incident.diagnosis.confidence ?? 'not provided'}
              </p>
              <ul>
                {(incident.diagnosis.evidence ?? []).map((item, index) => (
                  <li key={`${index}-${item}`}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {incident.evidence ? (
            <details className="card stack">
              <summary>
                Actual Docker and health evidence sent to Gemini
              </summary>
              <pre className="project-logs">
                {JSON.stringify(incident.evidence, null, 2)}
              </pre>
            </details>
          ) : null}
          {incident.proposal ? (
            <p className="dim">
              Proposed action:{' '}
              <code>
                {incident.proposal.tool}({incident.proposal.args.service})
              </code>
            </p>
          ) : null}
          {incident.timeline?.map((event, index) => (
            <div className="row project-event" key={`${event.ts}-${index}`}>
              <span className="mono dim">{time(event.ts)}</span>
              <b>{event.type}</b>
              <span>{event.title}</span>
            </div>
          ))}
          {incident.verifier ? (
            <div className="card stack">
              <h3>
                Independent verification ·{' '}
                {incident.verifier.passed ? 'Passed' : 'Failed'}
              </h3>
              {incident.verifier.checks?.services?.map((service) => (
                <div className="row" key={service.service}>
                  <span>{service.service}</span>
                  <span>running: {String(service.container_running)}</span>
                  <span>container health: {service.container_health}</span>
                  <span>HTTP: {service.http_status ?? 'failed'}</span>
                  <span>
                    database:{' '}
                    {service.database?.engine && service.database.status
                      ? `${service.database.engine}: ${service.database.status}`
                      : (service.database?.status ?? 'not reported')}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
          {incident.handoff ? (
            <div className="callout">
              <b>Operator handoff</b>
              <p>{incident.handoff.reason}</p>
              {incident.handoff.next_steps_for_operator ? (
                <p className="dim">
                  {incident.handoff.next_steps_for_operator}
                </p>
              ) : null}
            </div>
          ) : null}
        </article>
      ))}
    </div>
  )
}

function ActivityView({ projectId }: { projectId: string }) {
  const events = useQuery({
    queryKey: EVENTS_KEY(projectId),
    queryFn: () => projectApi.events(projectId),
    refetchInterval: 1500,
  })
  if (events.isLoading) return <LoadingCard />
  if (events.isError) return <CheckError message={events.error.message} />
  if (!events.data?.length)
    return (
      <div className="card empty-card">
        <b>No project activity</b>
        <p className="dim">
          Connection tests and health checks will be recorded here.
        </p>
      </div>
    )
  return (
    <div className="card stack">
      {(events.data ?? [])
        .slice()
        .reverse()
        .map((event) => (
          <div className="row project-event" key={event.id}>
            <span className="mono dim">{time(event.ts)}</span>
            <b>{event.type}</b>
            <span>{event.title}</span>
          </div>
        ))}
    </div>
  )
}

function SettingsView({
  project,
  projectId,
}: {
  project: ManagedProjectData
  projectId: string
}) {
  const client = useQueryClient()
  const [services, setServices] = useState<string[]>(project.service_whitelist)
  const [restart, setRestart] = useState(
    project.healing_permissions.restart_service,
  )
  const [mode, setMode] = useState<AgentMode>(project.mode)
  const [confirmed, setConfirmed] = useState(false)
  const save = useMutation({
    mutationFn: () =>
      projectApi.permissions(projectId, {
        service_whitelist: services,
        healing_permissions: { restart_service: restart },
        mode,
        confirm_autonomous: confirmed,
      }),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: STATE_KEY(projectId) }),
  })
  return (
    <div className="card stack">
      <h3>Project-scoped safety configuration</h3>
      <p className="dim">
        Changes apply only to containers discovered with this project’s Docker
        label.
      </p>
      <label className="field">
        <span>Recovery mode</span>
        <select
          className="input"
          value={mode}
          onChange={(event) => setMode(event.target.value as AgentMode)}
        >
          <option value="shadow">Shadow — propose only</option>
          <option value="approval">Approval — wait for an operator</option>
          <option value="autonomous">Autonomous — allow safe restart</option>
        </select>
      </label>
      <fieldset className="stack project-permissions">
        <legend>Restart allowlist</legend>
        {project.discovered_services.map((service) => (
          <label className="row" key={service.service}>
            <input
              type="checkbox"
              checked={services.includes(service.service)}
              onChange={(event) =>
                setServices((current) =>
                  event.target.checked
                    ? [...current, service.service]
                    : current.filter((value) => value !== service.service),
                )
              }
            />
            <span>{service.service}</span>
            <span className="dim mono">
              {service.container_name ?? service.container_id}
            </span>
          </label>
        ))}
        {!project.discovered_services.length ? (
          <p className="dim">
            Discover containers before granting permissions.
          </p>
        ) : null}
      </fieldset>
      <label className="row">
        <input
          type="checkbox"
          checked={restart}
          onChange={(event) => setRestart(event.target.checked)}
        />
        Enable <code>restart_service</code> for allowlisted services
      </label>
      {mode === 'autonomous' && restart ? (
        <label className="row">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          I explicitly authorize autonomous restart of the selected project
          containers.
        </label>
      ) : null}
      <div className="row">
        <span className="dim">Allowed action</span>
        <code>restart_service only</code>
        <span className="dim">Database and shell actions</span>
        <b>Unavailable</b>
      </div>
      {save.isError ? (
        <p className="err" role="alert">
          {save.error.message}
        </p>
      ) : null}
      <button
        className="btn primary"
        disabled={save.isPending}
        onClick={() => save.mutate()}
      >
        {save.isPending ? 'Saving…' : 'Save permissions and enable monitoring'}
      </button>
    </div>
  )
}

export function ManagedProjectLayout() {
  const { id = '' } = useParams()
  const location = useLocation()
  const projectQuery = useQuery({
    queryKey: STATE_KEY(id),
    queryFn: () => projectApi.state(id),
    enabled: Boolean(id),
    refetchInterval: 2000,
  })
  const tab = location.pathname.split('/')[3] ?? ''
  const project = projectQuery.data?.project
  const incidents = projectQuery.data?.incidents ?? []

  return (
    <Frame
      crumbs={[
        { label: 'Projects', to: '/projects' },
        { label: project?.project_name ?? id },
      ]}
      tabs={
        <nav className="nv-tabs" aria-label="Project">
          {[
            ['', 'Overview'],
            ['incidents', 'Incidents'],
            ['activity', 'Activity'],
            ['settings', 'Settings'],
          ].map(([path, label]) => (
            <NavLink
              key={label}
              to={path ? `/p/${id}/${path}` : `/p/${id}`}
              end
            >
              {label}
            </NavLink>
          ))}
        </nav>
      }
    >
      <div className="page-head">
        <div className="title-block">
          <h1>{project?.project_name ?? id}</h1>
          <Badge
            tone={project?.connection_status === 'connected' ? 'ok' : 'bad'}
          >
            {project?.connection_status ?? 'checking'}
          </Badge>
        </div>
        <a
          className="btn sm"
          href="http://localhost:3000"
          target="_blank"
          rel="noreferrer"
        >
          Visit app <Icon.External size={14} />
        </a>
      </div>
      {projectQuery.isLoading ? <LoadingCard /> : null}
      {projectQuery.isError ? (
        <CheckError message={projectQuery.error.message} />
      ) : null}
      {project && tab === '' ? (
        <ProjectOverview
          project={project}
          health={projectQuery.data?.health ?? null}
          incidents={incidents}
          projectId={id}
        />
      ) : null}
      {tab === 'incidents' ? <IncidentView incidents={incidents} /> : null}
      {tab === 'activity' ? <ActivityView projectId={id} /> : null}
      {project && tab === 'settings' ? (
        <SettingsView project={project} projectId={id} />
      ) : null}
    </Frame>
  )
}

export function ManagedProjectSetup() {
  const { id = '' } = useParams()
  const projectQuery = useQuery({
    queryKey: ['managed-project', id],
    queryFn: () => projectApi.get(id),
    enabled: Boolean(id),
  })
  if (projectQuery.isLoading)
    return (
      <Frame
        crumbs={[{ label: 'Projects', to: '/projects' }, { label: 'Setup' }]}
      >
        <LoadingCard />
      </Frame>
    )
  if (projectQuery.isError || !projectQuery.data) {
    return (
      <Frame
        crumbs={[{ label: 'Projects', to: '/projects' }, { label: 'Setup' }]}
      >
        <CheckError
          message={projectQuery.error?.message ?? 'Project not found'}
        />
      </Frame>
    )
  }
  return <ManagedProjectSetupForm id={id} project={projectQuery.data} />
}

function ManagedProjectSetupForm({
  id,
  project,
}: {
  id: string
  project: ManagedProjectData
}) {
  const navigate = useNavigate()
  const client = useQueryClient()
  const [step, setStep] = useState(0)
  const [error, setError] = useState('')
  const [serviceWhitelist, setServiceWhitelist] = useState<string[]>(
    project.service_whitelist,
  )
  const [restart, setRestart] = useState(
    project.healing_permissions.restart_service,
  )
  const [mode, setMode] = useState<AgentMode>(project.mode)
  const [confirmAutonomous, setConfirmAutonomous] = useState(false)
  const updateProject = async () => {
    await client.invalidateQueries({ queryKey: ['managed-project', id] })
    await client.invalidateQueries({ queryKey: STATE_KEY(id) })
  }
  const github = useMutation({
    mutationFn: () => projectApi.verifyGitHub(id),
    onSuccess: updateProject,
    onError: (reason) => setError(reason.message),
  })
  const connector = useMutation({
    mutationFn: () => projectApi.testConnector(id),
    onSuccess: updateProject,
    onError: (reason) => setError(reason.message),
  })
  const discover = useMutation({
    mutationFn: () => projectApi.discover(id),
    onSuccess: updateProject,
    onError: (reason) => setError(reason.message),
  })
  const healthCheck = useMutation({
    mutationFn: () => projectApi.check(id),
    onSuccess: async (result) => {
      await updateProject()
      if (!result.healthy)
        setError('The live Docker or HTTP health checks did not pass.')
      else setError('')
    },
    onError: (reason) => setError(reason.message),
  })
  const savePermissions = useMutation({
    mutationFn: () =>
      projectApi.permissions(id, {
        service_whitelist: serviceWhitelist,
        healing_permissions: { restart_service: restart },
        mode,
        confirm_autonomous: confirmAutonomous,
      }),
    onSuccess: async () => {
      await updateProject()
      navigate(`/p/${id}`)
    },
    onError: (reason) => setError(reason.message),
  })

  const steps = [
    'Repository',
    'Docker connector',
    'Health checks',
    'Permissions',
  ]
  const endpointHealthy = project.latest_health?.healthy === true

  return (
    <Frame
      crumbs={[
        { label: 'Projects', to: '/projects' },
        { label: project.project_name },
        { label: 'Setup' },
      ]}
    >
      <div className="narrow managed-setup">
        <ol className="stepper">
          {steps.map((label, index) => (
            <li
              key={label}
              className={index === step ? 'on' : index < step ? 'done' : ''}
            >
              <span className="stepper-n">{index + 1}</span>
              {label}
            </li>
          ))}
        </ol>
        {error ? (
          <div className="callout bad" role="alert">
            {error}
          </div>
        ) : null}
        {step === 0 ? (
          <section className="stack">
            <h1>Verify the GitHub repository</h1>
            <p className="dim">
              This checks public repository metadata only. It does not claim
              that GitHub access connects Docker infrastructure.
            </p>
            <div className="card stack">
              <div className="row">
                <span className="dim">Repository</span>
                <a
                  className="link"
                  href={project.github_repository}
                  target="_blank"
                  rel="noreferrer"
                >
                  {project.github_repository}
                </a>
              </div>
              <div className="row">
                <span className="dim">Status</span>
                <Badge
                  tone={project.github.status === 'verified' ? 'ok' : 'warn'}
                >
                  {project.github.status}
                </Badge>
              </div>
              {project.github.branch ? (
                <div className="row">
                  <span className="dim">Default branch</span>
                  <code>{project.github.branch}</code>
                </div>
              ) : null}
            </div>
            <div className="actions">
              <button
                className="btn"
                disabled={github.isPending}
                onClick={() => {
                  setError('')
                  github.mutate()
                }}
              >
                {github.isPending ? 'Checking GitHub…' : 'Verify repository'}
              </button>
              <button
                className="btn primary"
                disabled={project.github.status !== 'verified'}
                onClick={() => setStep(1)}
              >
                Continue
              </button>
            </div>
          </section>
        ) : null}
        {step === 1 ? (
          <section className="stack">
            <h1>Connect the local Docker Engine</h1>
            <p className="dim">
              Local-only connector. The browser never receives Docker socket
              access.
            </p>
            <div className="card stack">
              <div className="row">
                <span className="dim">Connector</span>
                <code>{project.connector_id}</code>
              </div>
              <div className="row">
                <span className="dim">Docker Engine</span>
                <Badge
                  tone={
                    project.connector.status === 'connected' ? 'ok' : 'warn'
                  }
                >
                  {project.connector.engine_version ?? project.connector.status}
                </Badge>
              </div>
              <div className="row">
                <span className="dim">Project label</span>
                <code>com.nirvighnam.project_id={project.project_id}</code>
              </div>
            </div>
            <div className="actions">
              <button
                className="btn"
                disabled={connector.isPending}
                onClick={() => {
                  setError('')
                  connector.mutate()
                }}
              >
                {connector.isPending ? 'Testing…' : 'Test Docker connection'}
              </button>
              <button
                className="btn"
                disabled={
                  discover.isPending || project.connector.status !== 'connected'
                }
                onClick={() => {
                  setError('')
                  discover.mutate()
                }}
              >
                {discover.isPending ? 'Discovering…' : 'Discover services'}
              </button>
              <button
                className="btn primary"
                disabled={!project.discovered_services.length}
                onClick={() => setStep(2)}
              >
                Continue
              </button>
            </div>
            {project.discovered_services.length ? (
              <Services projectId={id} services={project.discovered_services} />
            ) : (
              <div className="callout">
                <b>No labeled target container found.</b>
                <p className="dim">
                  In the ComplaintManagementSystem folder, set{' '}
                  <code>NIRVIGHNAM_PROJECT_ID={project.project_id}</code> in its{' '}
                  <code>.env</code>, then run{' '}
                  <code>docker compose up --build -d</code> and discover again.
                </p>
              </div>
            )}
          </section>
        ) : null}
        {step === 2 ? (
          <section className="stack">
            <h1>Verify application health</h1>
            <p className="dim">
              The agent performs a real HTTP request from the local connector
              and checks the container status plus the health rules you set
              for this project (status code, JSON fields, text).
            </p>
            <div className="card stack">
              <div className="row">
                <span className="dim">Endpoint</span>
                <code>
                  {Object.values(project.health_endpoints).join(', ')}
                </code>
              </div>
              <div className="row">
                <span className="dim">Last check</span>
                <span>{time(project.latest_health?.checked_at)}</span>
              </div>
              <div className="row">
                <span className="dim">Result</span>
                <Badge tone={endpointHealthy ? 'ok' : 'warn'}>
                  {project.latest_health
                    ? endpointHealthy
                      ? 'Verified healthy'
                      : 'Not passing'
                    : 'Not checked'}
                </Badge>
              </div>
            </div>
            {project.latest_health ? (
              <HealthDetails health={project.latest_health} />
            ) : null}
            <div className="actions">
              <button
                className="btn"
                disabled={healthCheck.isPending}
                onClick={() => {
                  setError('')
                  healthCheck.mutate()
                }}
              >
                {healthCheck.isPending ? 'Checking…' : 'Run live health check'}
              </button>
              <button
                className="btn primary"
                disabled={!endpointHealthy}
                onClick={() => setStep(3)}
              >
                Continue
              </button>
            </div>
          </section>
        ) : null}
        {step === 3 ? (
          <section className="stack">
            <h1>Choose monitoring and healing permissions</h1>
            <p className="dim">
              Monitoring is generic. Healing is off until you explicitly
              authorize a discovered service and the restart permission.
            </p>
            <fieldset className="stack project-permissions">
              <legend>Services allowed to restart</legend>
              {project.discovered_services.map((service) => (
                <label className="row" key={service.service}>
                  <input
                    type="checkbox"
                    checked={serviceWhitelist.includes(service.service)}
                    onChange={(event) =>
                      setServiceWhitelist((current) =>
                        event.target.checked
                          ? [...current, service.service]
                          : current.filter(
                              (value) => value !== service.service,
                            ),
                      )
                    }
                  />
                  <span>{service.service}</span>
                  <span className="mono dim">
                    {service.container_name ?? service.container_id}
                  </span>
                </label>
              ))}
            </fieldset>
            <label className="row">
              <input
                type="checkbox"
                checked={restart}
                onChange={(event) => setRestart(event.target.checked)}
              />
              Enable <code>restart_service</code>
            </label>
            <label className="field">
              <span>Starting mode</span>
              <select
                className="input"
                value={mode}
                onChange={(event) => setMode(event.target.value as AgentMode)}
              >
                <option value="shadow">Shadow — propose only</option>
                <option value="approval">
                  Approval — require operator approval
                </option>
                <option value="autonomous">
                  Autonomous — safe restart only
                </option>
              </select>
            </label>
            {mode === 'autonomous' && restart ? (
              <label className="row">
                <input
                  type="checkbox"
                  checked={confirmAutonomous}
                  onChange={(event) =>
                    setConfirmAutonomous(event.target.checked)
                  }
                />
                I authorize autonomous restart for the selected container(s).
              </label>
            ) : null}
            <div className="card stack">
              <b>Unavailable to the project agent</b>
              <p className="dim">
                Shell access, arbitrary Docker commands, database
                writes/deletes, and other project containers.
              </p>
            </div>
            <div className="actions">
              <button className="btn" onClick={() => setStep(2)}>
                Back
              </button>
              <button
                className="btn primary"
                disabled={
                  savePermissions.isPending ||
                  (mode === 'autonomous' && restart && !confirmAutonomous)
                }
                onClick={() => {
                  setError('')
                  savePermissions.mutate()
                }}
              >
                {savePermissions.isPending ? 'Saving…' : 'Complete setup'}
              </button>
            </div>
          </section>
        ) : null}
      </div>
    </Frame>
  )
}
