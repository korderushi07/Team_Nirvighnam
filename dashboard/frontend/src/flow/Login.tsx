import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/context'
import { Icon, Logo, ThemeToggle } from './ui'

export function Login() {
  const auth = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  if (auth.isAuthenticated) return <Navigate to="/projects" replace />

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setError('Enter a valid email address.')
      return
    }
    if (password.length < 1) {
      setError('Enter a password.')
      return
    }
    await auth.login(email.trim())
    navigate('/projects')
  }

  async function github() {
    await auth.login('dev@github.demo')
    navigate('/projects')
  }

  return (
    <div className="auth">
      <div className="auth-top">
        <Logo />
        <ThemeToggle />
      </div>
      <form className="auth-card rise" onSubmit={submit} noValidate>
        <h1>Sign in</h1>
        <p className="dim">Demo sign-in. Any email and password works.</p>

        <button type="button" className="btn lg block" onClick={github}>
          <Icon.Github /> Continue with GitHub
        </button>
        <div className="or">
          <span>or</span>
        </div>

        <label className="field">
          <span>Email</span>
          <input
            className="input"
            type="email"
            autoComplete="email"
            autoFocus
            placeholder="you@company.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        {error ? <p className="err">{error}</p> : null}
        <button type="submit" className="btn primary lg block">
          Continue
        </button>
        <Link to="/" className="back">
          ← Back to home
        </Link>
      </form>
    </div>
  )
}
