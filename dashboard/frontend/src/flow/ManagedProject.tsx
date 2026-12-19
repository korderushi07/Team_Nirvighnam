import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { projectApi, saveProjectToken } from '../lib/api'
import type {
  AgentMode,
  ManagedProject as ManagedProjectData,
  ProjectIncident,
  ProjectService,
} from '../types/api'
import { Badge, Dot, Icon } from './ui'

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

export function CheckError({ message }: { message: string }) {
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

export function Services({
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

export function HealthDetails({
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

export function ManagedControls({
  project,
  incidents,
  projectId,
  onDone,
}: {
  project: ManagedProjectData
  incidents: ProjectIncident[]
  projectId: string
  onDone?: (message: string) => void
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

  return (
    <div className="stack">
      <div className="toolbar">
        <div className="toolbar-l">
          <span className="dim">Recovery mode</span>
          <Badge>{project.mode}</Badge>
          <span className="dim hide-sm">
            Restart permission:{' '}
            {project.healing_permissions.restart_service
              ? project.service_whitelist.join(', ') || 'none'
              : 'off'}
          </span>
        </div>
        <span className="grow" />
        <button
          className="btn sm"
          disabled={check.isPending}
          onClick={() =>
            check.mutate(undefined, {
              onSuccess: (r) =>
                onDone?.(r.healthy ? 'Health check passed' : 'Health check failed'),
            })
          }
        >
          <Icon.Refresh size={14} />
          {check.isPending ? 'Checking…' : 'Check now'}
        </button>
        <button
          className="btn sm primary"
          disabled={investigate.isPending}
          onClick={() =>
            investigate.mutate(undefined, {
              onSuccess: () => onDone?.('Investigation started'),
            })
          }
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
      {approval ? (
        <div className="callout warn" role="alert">
          <div className="callout-h">Restart approval requested</div>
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
    </div>
  )
}


export function ConnectionEvidence({
  project,
  incidents,
}: {
  project: ManagedProjectData
  incidents: ProjectIncident[]
}) {
  const lastGood = [...(project.health_history ?? [])]
    .reverse()
    .find((item) => item.healthy)
  const verifiedIncident = lastVerified(incidents)
  return (
    <div className="cards two">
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
  )
}


export function SettingsView({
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
