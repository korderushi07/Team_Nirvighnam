import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/context'
import { Dot, Icon, Logo, Reveal, ThemeToggle } from './ui'

const DEMO: Array<[string, string, string]> = [
  ['bad', '12:04:11', 'Checkout journey failing'],
  ['info', '12:04:14', 'Diagnosing: queue, logs, deploys'],
  ['ok', '12:04:19', 'Policy check passed'],
  ['info', '12:04:21', 'Rolling back worker config to v1'],
  ['ok', '12:04:52', 'Verified: 12 of 12 runs passed'],
]

function HealingDemo() {
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const id = setInterval(() => setTick((value) => (value + 1) % (DEMO.length + 4)), 1100)
    return () => clearInterval(id)
  }, [])

  const shown = Math.min(tick, DEMO.length)
  const healed = tick >= DEMO.length
  const failing = tick >= 1 && !healed
  return (
    <div className="demo" id="demo">
      <div className="demo-bar">
        <span className="demo-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="mono dim">ticketnest · production</span>
        <span className={`badge ${healed ? 'ok' : failing ? 'bad' : ''}`}>
          <Dot tone={healed ? 'ok' : failing ? 'bad' : ''} live={!healed} />
          {healed ? 'Healed' : failing ? 'Failing' : 'Healthy'}
        </span>
      </div>
      <div className="demo-body" aria-live="polite">
        {DEMO.slice(0, shown).map(([tone, time, text]) => (
          <div className="demo-line" key={time}>
            <span className="mono dim">{time}</span>
            <Dot tone={tone as 'ok' | 'bad' | 'info'} />
            <span>{text}</span>
          </div>
        ))}
        {shown === 0 ? <div className="demo-line dim">All systems normal.</div> : null}
      </div>
    </div>
  )
}

const FEATURES = [
  {
    icon: <Icon.Radar size={20} />,
    title: 'Catches silent failures',
    text: 'A robot customer tests real journeys, not just whether containers are up.',
  },
  {
    icon: <Icon.Shield size={20} />,
    title: 'Fixes within guardrails',
    text: 'Every action passes a policy gate written in code, not in a prompt.',
  },
  {
    icon: <Icon.Proof size={20} />,
    title: 'Proves it worked',
    text: 'An independent verifier decides recovery. The AI never grades itself.',
  },
]

const STEPS = [
  ['Connect', 'Create a project and link your service.'],
  ['Choose autonomy', 'Observe only, ask first, or act on its own.'],
  ['Watch it heal', 'Get a verified report for every incident.'],
]

export function Landing() {
  const auth = useAuth()
  const cta = auth.isAuthenticated ? '/projects' : '/login'
  return (
    <div className="landing">
      <header className="bar">
        <div className="wrap bar-in">
          <Logo />
          <span className="grow" />
          <ThemeToggle />
          {auth.isAuthenticated ? (
            <Link to="/projects" className="btn primary sm">
              Dashboard
            </Link>
          ) : (
            <>
              <Link to="/login" className="btn ghost sm">
                Sign in
              </Link>
              <Link to="/login" className="btn primary sm">
                Get started
              </Link>
            </>
          )}
        </div>
      </header>

      <section className="nv-hero">
        <div className="hero-glow" aria-hidden="true" />
        <div className="hero-grid" aria-hidden="true" />
        <div className="wrap hero-in">
          <span className="pill rise" style={{ animationDelay: '0ms' }}>
            <Dot tone="ok" live /> Self-healing for production apps
          </span>
          <h1 className="rise" style={{ animationDelay: '80ms' }}>
            <span className="grad">Your app breaks.</span>
            <br />
            It fixes itself.
          </h1>
          <p className="lede rise" style={{ animationDelay: '160ms' }}>
            Detect failures, apply safe fixes, and verify recovery. Automatically.
          </p>
          <div className="hero-cta rise" style={{ animationDelay: '240ms' }}>
            <Link to={cta} className="btn primary lg">
              Get started <Icon.Arrow />
            </Link>
            <a href="#demo" className="btn lg">
              See it work
            </a>
          </div>
          <div className="rise" style={{ animationDelay: '360ms' }}>
            <HealingDemo />
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="features">
            {FEATURES.map((feature, index) => (
              <Reveal key={feature.title} delay={index * 90}>
                <div className="feature">
                  <span className="feature-icon">{feature.icon}</span>
                  <h3>{feature.title}</h3>
                  <p>{feature.text}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <Reveal>
            <h2 className="section-title">Up and running in three steps</h2>
          </Reveal>
          <div className="steps">
            {STEPS.map(([title, text], index) => (
              <Reveal key={title} delay={index * 90}>
                <div className="step">
                  <span className="step-n mono">0{index + 1}</span>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="section closing">
        <div className="wrap">
          <Reveal>
            <h2 className="section-title">Ready when you are.</h2>
            <Link to={cta} className="btn primary lg">
              Create your first project <Icon.Arrow />
            </Link>
          </Reveal>
        </div>
      </section>

      <footer className="foot">
        <div className="wrap foot-in">
          <Logo />
          <span className="dim">Team Nirvighnam</span>
        </div>
      </footer>
    </div>
  )
}
