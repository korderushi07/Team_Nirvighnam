import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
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

function HealingDemo({ anchor = false }: { anchor?: boolean }) {
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const id = setInterval(() => setTick((value) => (value + 1) % (DEMO.length + 4)), 1100)
    return () => clearInterval(id)
  }, [])

  const shown = Math.min(tick, DEMO.length)
  const healed = tick >= DEMO.length
  const failing = tick >= 1 && !healed
  return (
    <div className="demo" id={anchor ? 'demo' : undefined}>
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

/** Static illustration of the dashboard layout. Labeled as such: it shows no live data. */
function ProductPreview() {
  const points = [32, 30, 34, 31, 29, 33, 64, 88, 41, 30, 28, 31, 30, 29, 32, 30]
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${(i / (points.length - 1)) * 100},${100 - p}`).join('')
  return (
    <div className="preview" aria-label="Illustration of the Nirvighnam dashboard">
      <div className="preview-bar">
        <span className="demo-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="mono dim">Projects / your-service / Overview</span>
      </div>
      <div className="preview-body">
        <div className="preview-side">
          <span className="on">Overview</span>
          <span>Monitoring</span>
          <span>Infrastructure map</span>
          <span>Incidents</span>
          <span>Activity</span>
          <span>Self-healing</span>
          <span>Analytics</span>
        </div>
        <div className="preview-main">
          <div className="preview-tiles">
            <div>
              Check success<b>—</b>
            </div>
            <div>
              Active incidents<b>—</b>
            </div>
            <div>
              Verified recoveries<b>—</b>
            </div>
            <div>
              Healthy services<b>—</b>
            </div>
          </div>
          <div className="preview-chart">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <path d={d} fill="none" stroke="var(--info)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
            </svg>
          </div>
          <HealingDemo />
        </div>
      </div>
      <div className="preview-note">Illustration. Your dashboard shows live data from your own agent.</div>
    </div>
  )
}

const FEATURES = [
  {
    icon: <Icon.Radar size={20} />,
    title: 'Catches silent failures',
    text: 'A robot customer tests real journeys, and HTTP health rules check what your app reports, not just whether containers are up.',
  },
  {
    icon: <Icon.Shield size={20} />,
    title: 'Fixes within guardrails',
    text: 'Every action passes a policy gate written in code, not in a prompt. Unknown or forbidden tools are blocked.',
  },
  {
    icon: <Icon.Proof size={20} />,
    title: 'Proves it worked',
    text: 'An independent verifier decides recovery. The AI never grades itself.',
  },
  {
    icon: <Icon.Lock size={20} />,
    title: 'You set the autonomy',
    text: 'Shadow, approval or autonomous mode per project, with per-service restart allowlists.',
  },
  {
    icon: <Icon.Timeline size={20} />,
    title: 'Every step is auditable',
    text: 'Thoughts, tool calls, policy decisions and verification results stream into one timeline.',
  },
  {
    icon: <Icon.Doc size={20} />,
    title: 'Hand-offs, not dead ends',
    text: 'When a fix is not allowed, you get the hypothesis, evidence, attempts and next steps.',
  },
]

const FLOW: Array<[string, string, ReactNode]> = [
  ['Detect', 'Canary journeys and health rules fail. An incident opens with the evidence attached.', <Icon.Radar size={18} key="d" />],
  ['Diagnose', 'The model reads logs, status and history with read-only tools and records a root cause.', <Icon.Spark size={18} key="g" />],
  ['Heal', 'One reversible fix, only if the policy gate and your mode allow it.', <Icon.Box size={18} key="h" />],
  ['Verify', 'An independent check confirms recovery, or the incident escalates with a full report.', <Icon.Proof size={18} key="v" />],
]

const INTEGRATIONS: Array<[string, string, ReactNode, boolean]> = [
  ['Docker Engine', 'Local connector reads container state and logs, and restarts allowlisted services.', <Icon.Box size={16} key="1" />, false],
  ['Docker Compose', 'Projects are discovered by their com.nirvighnam labels.', <Icon.Server size={16} key="2" />, false],
  ['GitHub', 'Public repository metadata is verified during setup.', <Icon.Github size={16} key="3" />, false],
  ['Google Gemini', 'Tool-calling diagnosis through the OpenAI-compatible endpoint.', <Icon.Spark size={16} key="4" />, false],
  ['HTTP health endpoints', 'Status, JSON field and text rules for any language or framework.', <Icon.Pulse size={16} key="5" />, false],
  ['PostgreSQL & Redis', 'Read-only diagnostics for the TicketNest reference app.', <Icon.Doc size={16} key="6" />, false],
  ['Slack & email', 'Operator notifications outside the dashboard.', <Icon.Bell size={16} key="7" />, true],
  ['Remote Docker & Kubernetes', 'Connectors beyond the local Docker host.', <Icon.Network size={16} key="8" />, true],
]

const LAYERS: Array<[string, string, ReactNode]> = [
  ['Model proposes', 'tool call + why', <Icon.Spark size={16} key="a" />],
  ['Tool whitelist', 'unknown → blocked', <Icon.List size={16} key="b" />],
  ['Policy gate', 'rules R0–R8', <Icon.Shield size={16} key="c" />],
  ['Mode & approval', 'shadow · approval · auto', <Icon.Lock size={16} key="d" />],
  ['Verifier', 'decides recovery', <Icon.Proof size={16} key="e" />],
]

const SECURITY: Array<[string, string]> = [
  ['Admin token stays server-side', 'The dashboard proxy injects it. Browsers only ever hold a project-scoped token.'],
  ['Project isolation', 'The agent only sees and restarts containers carrying the project’s label.'],
  ['No shell, no database writes', 'Projects get read tools plus restart_service, nothing else.'],
  ['Restart circuit breaker', 'Repeated restarts pause automation until an operator resets it.'],
  ['Health URL guard', 'Nirvighnam’s own services, localhost and cloud metadata addresses are refused.'],
]

const USE_CASES: Array<[string, string, string]> = [
  ['On-call', 'Fewer 3 a.m. pages', 'Safe, reversible fixes such as a stuck worker or a bad config roll back on their own and are verified.'],
  ['Platform teams', 'Guardrails you can read', 'Autonomy is decided by code you can review, not a prompt you have to trust.'],
  ['Post-mortems', 'Reports that write themselves', 'Root cause, evidence, actions and verification are captured for every incident.'],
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
      <header className="landing-nav-shell">
        <div className="wrap">
          <div className="landing-nav">
            <Link to="/" className="landing-nav-mark" aria-label="Nirvighnam home">
              <img src="/nirvighnam-mark.png" alt="" aria-hidden="true" />
            </Link>
            <nav className="land-nav" aria-label="Sections">
              <a href="#how">How it works</a>
              <a href="#features">Features</a>
              <a href="#integrations">Integrations</a>
              <a href="#security">Security</a>
            </nav>
            <span className="grow" />
            <ThemeToggle />
            {auth.isAuthenticated ? (
              <Link to="/projects" className="landing-nav-cta">
                Dashboard
              </Link>
            ) : (
              <>
                <Link to="/login" className="landing-nav-signin">
                  Sign in
                </Link>
                <Link to="/login" className="landing-nav-cta">
                  Get started
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <section className="nv-hero">
        <div className="hero-glow" aria-hidden="true" />
        <div className="hero-grid" aria-hidden="true" />
        <div className="hero-landscape" aria-hidden="true">
          <span className="mountain mountain-far" />
          <span className="mountain mountain-mid" />
          <span className="mountain mountain-front" />
        </div>
        <div className="wrap hero-in">
          <div className="hero-content">
            <div className="hero-copy">
              <span className="pill rise" style={{ animationDelay: '0ms' }}>
                <Dot tone="ok" live /> Self-healing for production apps
              </span>
              <h1 className="rise" style={{ animationDelay: '80ms' }}>
                <span className="grad">Your apps break.</span>
                <br />
                You keep the sign-off.
              </h1>
              <p className="lede rise" style={{ animationDelay: '160ms' }}>
                Nirvighnam detects failures, proposes safe fixes, and verifies recovery—with autonomy set by you.
              </p>
              <div className="hero-cta rise" style={{ animationDelay: '240ms' }}>
                <Link to={cta} className="btn primary lg">
                  Get started <Icon.Arrow />
                </Link>
                <a href="#demo" className="btn lg">
                  See it work
                </a>
              </div>
            </div>
            <div className="hero-visual rise" style={{ animationDelay: '300ms' }}>
              <HealingDemo anchor />
            </div>
          </div>
          <div className="hero-proof" aria-label="Nirvighnam workflow">
            <span>From first signal to verified recovery</span>
            <div>
              <span><Icon.Pulse size={15} /> Detection</span>
              <span><Icon.Shield size={15} /> Guardrails</span>
              <span><Icon.Proof size={15} /> Verification</span>
              <span><Icon.Timeline size={15} /> Audit trail</span>
            </div>
          </div>
        </div>
      </section>

      <section className="section control-section" id="preview">
        <div className="wrap control-layout">
          <Reveal>
            <div className="control-copy">
              <span className="section-eyebrow"><Icon.Shield size={15} /> Human-led autonomy</span>
              <h2 className="section-title">Autonomy ends where your guardrails begin.</h2>
              <p className="control-lede">
                Let the agent handle the operational work. Keep the boundaries, approvals, and final say in your hands.
              </p>
              <div className="control-points">
                <div><Icon.Check size={16} /><span><b>Policy before action</b><small>Every proposed fix passes explicit, reviewable rules.</small></span></div>
                <div><Icon.Check size={16} /><span><b>Recovery is verified</b><small>An independent check—not the model—decides if it worked.</small></span></div>
                <div><Icon.Check size={16} /><span><b>Nothing happens in the dark</b><small>Evidence, decisions, and actions stay in one timeline.</small></span></div>
              </div>
            </div>
          </Reveal>
          <Reveal delay={100}>
            <div className="control-preview">
              <ProductPreview />
            </div>
          </Reveal>
        </div>
      </section>

      <section className="section" id="how">
        <div className="wrap">
          <Reveal>
            <h2 className="section-title">Detect → Diagnose → Heal → Verify</h2>
            <p className="section-sub">
              The model reasons. Code decides what is allowed and what counts as fixed.
            </p>
          </Reveal>
          <div className="flow4">
            {FLOW.map(([title, text, icon], index) => (
              <Reveal key={title} delay={index * 80}>
                <div className="flow4-step">
                  <span className="flow4-n">0{index + 1}</span>
                  <span className="flow4-ic">{icon}</span>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="section" id="features">
        <div className="wrap">
          <Reveal>
            <h2 className="section-title">Built for safe autonomy</h2>
          </Reveal>
          <div className="feat-grid">
            {FEATURES.map((feature, index) => (
              <Reveal key={feature.title} delay={(index % 3) * 90}>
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

      <section className="section" id="integrations">
        <div className="wrap">
          <Reveal>
            <h2 className="section-title">Integrations</h2>
            <p className="section-sub">What works today, and what is on the roadmap. Nothing listed as supported is simulated.</p>
          </Reveal>
          <div className="integrations">
            {INTEGRATIONS.map(([name, text, icon, planned], index) => (
              <Reveal key={name} delay={(index % 4) * 60}>
                <div className={`integ ${planned ? 'planned' : ''}`}>
                  <div className="integ-top">
                    {icon}
                    <b>{name}</b>
                    <span className={`tag ${planned ? '' : 'ok'}`}>{planned ? 'Planned' : 'Supported'}</span>
                  </div>
                  <p>{text}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="section" id="security">
        <div className="wrap">
          <Reveal>
            <h2 className="section-title">Security architecture</h2>
          </Reveal>
          <div className="sec-grid">
            <Reveal>
              <div className="sec-layers" aria-label="Request path through the guardrails">
                {LAYERS.map(([name, detail, icon]) => (
                  <div className="sec-layer" key={name}>
                    {icon}
                    <b>{name}</b>
                    <span className="mono">{detail}</span>
                  </div>
                ))}
              </div>
            </Reveal>
            <Reveal delay={90}>
              <div className="sec-list">
                {SECURITY.map(([title, text]) => (
                  <div key={title}>
                    <Icon.Check size={16} />
                    <span>
                      <b>{title}</b>
                      <p>{text}</p>
                    </span>
                  </div>
                ))}
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      <section className="section" id="use-cases">
        <div className="wrap">
          <Reveal>
            <h2 className="section-title">Where it helps</h2>
          </Reveal>
          <div className="usecases">
            {USE_CASES.map(([tag, title, text], index) => (
              <Reveal key={title} delay={index * 90}>
                <div className="usecase">
                  <span className="tag">{tag}</span>
                  <h3>{title}</h3>
                  <p>{text}</p>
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
          <div className="closing-art" aria-hidden="true">
            <span className="closing-orb" />
            <span className="closing-cube cube-small">
              <i className="face front" />
              <i className="face side" />
              <i className="face top" />
            </span>
            <span className="closing-cube cube-large">
              <i className="face front" />
              <i className="face side" />
              <i className="face top" />
            </span>
            <span className="closing-cube cube-small">
              <i className="face front" />
              <i className="face side" />
              <i className="face top" />
            </span>
          </div>
        </div>
      </section>

      <footer className="foot">
        <div className="wrap">
          <div className="foot-grid">
            <div className="foot-col">
              <Logo />
              <span className="dim">AI on-call that fixes safe failures and proves it.</span>
            </div>
            <div className="foot-col">
              <b>Product</b>
              <a href="#how">How it works</a>
              <a href="#features">Features</a>
              <a href="#integrations">Integrations</a>
            </div>
            <div className="foot-col">
              <b>Trust</b>
              <a href="#security">Security architecture</a>
              <a href="#use-cases">Use cases</a>
            </div>
            <div className="foot-col">
              <b>Get started</b>
              <Link to={cta}>{auth.isAuthenticated ? 'Open dashboard' : 'Sign in'}</Link>
              <Link to={auth.isAuthenticated ? '/new' : '/login'}>Add a project</Link>
            </div>
          </div>
          <div className="foot-bottom">
            <span>© {new Date().getFullYear()} Team Nirvighnam</span>
            <span>Self-hosted · runs on your Docker host</span>
          </div>
        </div>
      </footer>
    </div>
  )
}
