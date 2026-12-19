import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/context'
import { Button } from '../components/Primitives'

export function Login() {
  const auth = useAuth()
  const navigate = useNavigate()

  async function login() {
    await auth.login()
    navigate('/overview')
  }

  return (
    <main className="login-page">
      <section className="login-card">
        <div className="login-mark" aria-hidden="true">
          <i />
        </div>
        <p className="eyebrow">Self-Healing</p>
        <h1>Welcome to your reliability control room.</h1>
        <p>
          Detect failures, understand root causes, execute policy-controlled
          recovery, and verify every outcome.
        </p>
        <Button className="login-button" onClick={login}>
          Login
        </Button>
        <small>Dummy authentication for this release.</small>
      </section>
    </main>
  )
}
