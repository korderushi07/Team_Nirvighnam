import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { projectApi, saveProjectToken } from '../lib/api'
import { rememberBackendProject } from './store'
import { Frame } from './ui'

/** "db.ok = true" lines -> {"db.ok": true}. Values: true/false, numbers, otherwise text. */
function parseJsonChecks(text: string): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {}
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const at = line.indexOf('=')
    if (at < 1) throw new Error(`JSON check "${line}" must look like path = value`)
    const key = line.slice(0, at).trim()
    const value = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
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

export function NewProject() {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [repository, setRepository] = useState('')
  const [service, setService] = useState('app')
  const [healthUrl, setHealthUrl] = useState(
    'http://host.docker.internal:3000/health',
  )
  const [expectStatus, setExpectStatus] = useState('200')
  const [expectText, setExpectText] = useState('')
  const [jsonChecks, setJsonChecks] = useState('')
  const [error, setError] = useState('')
  const [sessionOnly, setSessionOnly] = useState(false)
  const [pending, setPending] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    if (!name.trim() || !repository.trim()) {
      setError('Enter a project name and GitHub repository URL.')
      return
    }
    setPending(true)
    try {
      const serviceName = service.trim() || 'app'
      const created = await projectApi.create({
        project_name: name.trim(),
        github_repository: repository.trim(),
        project_type: 'generic_http',
        deployment_type: 'docker-compose',
        health_endpoints: { [serviceName]: healthUrl.trim() },
        health_checks: {
          [serviceName]: {
            expect_status: Number(expectStatus) || 200,
            expect_json: parseJsonChecks(jsonChecks),
            expect_text: expectText.trim() || null,
          },
        },
      })
      setSessionOnly(
        !saveProjectToken(created.project.project_id, created.project_token),
      )
      rememberBackendProject(created.project)
      navigate(`/p/${created.project.project_id}/setup`)
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Could not create the backend project.',
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <Frame
      crumbs={[
        { label: 'Projects', to: '/projects' },
        { label: 'New project' },
      ]}
    >
      <form
        className="narrow rise"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <h1>Create a project</h1>
        <p className="dim">
          Register a separately monitored Docker Compose project.
        </p>

        <label className="field">
          <span>Project name</span>
          <input
            className="input"
            autoFocus
            placeholder="my-service"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="field">
          <span>GitHub repository</span>
          <input
            className="input"
            type="url"
            placeholder="https://github.com/owner/repository"
            value={repository}
            onChange={(event) => setRepository(event.target.value)}
          />
          <small className="dim">
            The repository is verified separately from Docker connectivity.
          </small>
        </label>
        <label className="field">
          <span>Service name</span>
          <input
            className="input"
            placeholder="app"
            value={service}
            onChange={(event) => setService(event.target.value)}
          />
          <small className="dim">
            Must match the <code>com.nirvighnam.service_name</code> label on
            the container.
          </small>
        </label>
        <label className="field">
          <span>Health URL</span>
          <input
            className="input"
            type="url"
            value={healthUrl}
            onChange={(event) => setHealthUrl(event.target.value)}
          />
          <small className="dim">
            Any http(s) URL the agent can reach, e.g. the host port published by
            Docker Compose. Nirvighnam's own services, localhost and cloud
            metadata addresses are blocked.
          </small>
        </label>
        <label className="field">
          <span>Expected HTTP status</span>
          <input
            className="input"
            inputMode="numeric"
            value={expectStatus}
            onChange={(event) => setExpectStatus(event.target.value)}
          />
        </label>
        <label className="field">
          <span>Response must contain (optional)</span>
          <input
            className="input"
            placeholder="ok"
            value={expectText}
            onChange={(event) => setExpectText(event.target.value)}
          />
        </label>
        <label className="field">
          <span>JSON checks (optional, one per line)</span>
          <textarea
            className="input"
            rows={3}
            placeholder={'status = ok\ndatabase.status = ok'}
            value={jsonChecks}
            onChange={(event) => setJsonChecks(event.target.value)}
          />
          <small className="dim">
            Dotted path = expected value. Leave empty to accept any response
            with the expected status.
          </small>
        </label>
        <div className="card">
          <b>Deployment profile</b>
          <p className="dim">Docker Compose · any language · any database</p>
          <small className="dim">
            Health is judged only by the rules above plus the container state.
          </small>
        </div>
        {error ? <p className="err">{error}</p> : null}
        {sessionOnly ? (
          <p className="dim">
            Browser storage is unavailable. This project token remains in this
            tab only; reloading will require project access to be
            re-established.
          </p>
        ) : null}

        <div className="actions">
          <Link to="/projects" className="btn ghost">
            Cancel
          </Link>
          <button type="submit" className="btn primary" disabled={pending}>
            {pending ? 'Creating…' : 'Create and connect'}
          </button>
        </div>
      </form>
    </Frame>
  )
}
