import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useServiceLinks } from './config'
import { addProject } from './store'
import { Frame } from './ui'

export function NewProject() {
  const navigate = useNavigate()
  const links = useServiceLinks()
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) {
      setError('Give your project a name.')
      return
    }
    const id = addProject(name, url || links.shop_url)
    navigate(`/p/${id}/setup`)
  }

  return (
    <Frame crumbs={[{ label: 'Projects', to: '/projects' }, { label: 'New project' }]}>
      <form className="narrow rise" onSubmit={submit} noValidate>
        <h1>Create a project</h1>
        <p className="dim">A project is one service the agent watches and heals.</p>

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
          <span>Service URL</span>
          <input
            className="input"
            placeholder={links.shop_url}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          <small className="dim">Where your service runs. Optional.</small>
        </label>
        {error ? <p className="err">{error}</p> : null}

        <div className="actions">
          <Link to="/projects" className="btn ghost">
            Cancel
          </Link>
          <button type="submit" className="btn primary">
            Continue to setup
          </button>
        </div>
      </form>
    </Frame>
  )
}
