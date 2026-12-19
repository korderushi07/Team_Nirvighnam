import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import ControlRoom, {
  Badge,
  Icon,
  Matrix,
  Modal,
  Stepper,
  Timeline,
  demo,
  seedEvents,
} from './App'
import type { CoreSnapshot } from './App'

const mono = 'font-mono text-xs font-medium uppercase tracking-[.12em]'
const panel = 'rounded-xl border border-line bg-surface'
const btn =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-strong bg-raised px-4 text-sm font-medium transition-colors hover:bg-[#272727] disabled:cursor-not-allowed disabled:text-faint'
const light = `${btn} !border-[#f5f5f5] !bg-[#f5f5f5] text-[#141414] hover:!bg-[#ddd]`
const ghost =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm text-muted hover:bg-raised hover:text-white'
const field =
  'min-h-11 w-full min-w-0 rounded-lg border border-strong bg-base px-3 py-2 text-sm text-white placeholder:text-faint'
const danger = `${btn} !border-[#c93450] !bg-[#a9223a]`
const section = 'border-b border-line px-5 py-16 md:px-12 lg:px-20 lg:py-24'
type Nav = (path: string) => void
const routes = [
  ['Control Room', '/app', 'grid'],
  ['Incidents', '/incidents', 'history'],
  ['Connections', '/app/connections', 'activity'],
  ['Policies', '/app/policies', 'shield'],
  ['Agent', '/app/agent', 'radar'],
  ['Notifications', '/app/notifications', 'bolt'],
  ['Audit', '/app/audit', 'report'],
  ['Chaos Console', '/app/chaos', 'bolt'],
  ['Team', '/app/team', 'box'],
  ['API keys', '/app/api-keys', 'lock'],
  ['Billing', '/app/billing', 'bars'],
  ['Settings', '/app/settings', 'terminal'],
] as const
const externalPaths = new Set(['/incidents'])
const modes = ['Shadow', 'Approval', 'Autonomous']
const modeCopy = [
  'Observe and report. No changes are made.',
  'Propose an action and wait for an operator to approve it.',
  'Apply allowed actions automatically, then verify the outcome.',
]
const modeFlow = [
  'Agent → Report',
  'Agent → Operator → Action',
  'Agent → Policy → Action',
]
const rules = [
  [
    'R1',
    'Read-only observation',
    'ALLOW',
    'Read queue depth and inspect logs.',
  ],
  [
    'R2',
    'Approved action list',
    'BLOCK',
    'Reject a tool outside the allowed set.',
  ],
  [
    'R3',
    'Human approval',
    'REQUIRE APPROVAL',
    'Wait for consent before retrying affected orders.',
  ],
  [
    'R4',
    'Limit blast radius',
    'BLOCK',
    'Prevent a bulk replay beyond the configured limit.',
  ],
  [
    'R5',
    'Attempt budget',
    'BLOCK',
    'Stop healing once the maximum attempts are reached.',
  ],
  [
    'R6',
    'Protect secrets',
    'BLOCK',
    'Do not include credentials in action output.',
  ],
  [
    'R7',
    'Independent verification',
    'BLOCK',
    'Do not mark recovered until the canary passes.',
  ],
  [
    'R8',
    'Escalate on uncertainty',
    'REQUIRE APPROVAL',
    'Hand off if recovery cannot be confirmed.',
  ],
]
const faqs = [
  [
    'Why isn’t container health enough?',
    'A running container tells you a process is alive. A canary checks whether a customer can actually complete the journey and receive a ticket.',
  ],
  [
    'Does Faultline change anything by default?',
    'Start in Shadow mode: the agent observes and reports without taking action.',
  ],
  [
    'Who decides if an incident is recovered?',
    'An independent canary checks the customer journey. The LLM proposes actions but does not decide the outcome.',
  ],
  [
    'Can I review actions before they run?',
    'Yes. Approval mode pauses a proposed action for operator review.',
  ],
  [
    'What happens if the LLM is unavailable?',
    'The agent reports the problem and escalates the incident to a human.',
  ],
  [
    'Is Chaos Console connected to live traffic?',
    'No. This preview only simulates faults locally and disables the console’s fault actions when APIs are connected.',
  ],
  [
    'Can I try it without connecting anything?',
    'Yes. Open the Control Room demo or play back the example incident on this page.',
  ],
]
function Link({
  to,
  go,
  children,
  className = ghost,
}: {
  to: string
  go: Nav
  children: ReactNode
  className?: string
}) {
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
          e.preventDefault()
          go(to)
        }
      }}
    >
      {children}
    </a>
  )
}
function Brand({ go }: { go: Nav }) {
  return (
    <Link
      to="/"
      go={go}
      className="inline-flex min-h-11 shrink-0 items-center gap-2.5 rounded text-lg font-semibold tracking-tight"
    >
      <span className="grid size-8 place-items-center rounded-md border border-signal/40 bg-signal/10 text-signal">
        <Icon name="mark" size={21} />
      </span>
      Faultline<span className="-ml-2.5 text-signal">.</span>
    </Link>
  )
}
function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <div className={`${mono} flex items-center gap-2 text-muted`}>
      <span className="size-1.5 bg-signal" />
      {children}
    </div>
  )
}
function Heading({
  kicker,
  title,
  text,
}: {
  kicker: string
  title: string
  text?: string
}) {
  return (
    <div className="mb-7">
      <Eyebrow>{kicker}</Eyebrow>
      <h1 className="mt-3 text-[clamp(2rem,4vw,3rem)] leading-[1.08] tracking-[-.045em]">
        {title}
      </h1>
      {text && (
        <p className="mt-3 max-w-2xl text-base leading-relaxed text-muted">
          {text}
        </p>
      )}
    </div>
  )
}
function HeroArt() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1200 680"
      preserveAspectRatio="xMaxYMid slice"
      className="absolute inset-0 size-full"
    >
      <defs>
        <pattern
          id="hero-dot"
          width="13"
          height="13"
          patternUnits="userSpaceOnUse"
        >
          <circle cx="2" cy="2" r="1" fill="#686368" />
        </pattern>
        <radialGradient id="hero-fade" cx="73%" cy="48%" r="60%">
          <stop stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="hero-red">
          <stop stopColor="#771a26" stopOpacity=".6" />
          <stop offset="1" stopColor="#380d17" stopOpacity="0" />
        </radialGradient>
        <mask id="hero-mask">
          <rect width="1200" height="680" fill="url(#hero-fade)" />
        </mask>
      </defs>
      <ellipse cx="944" cy="325" rx="335" ry="270" fill="url(#hero-red)" />
      <g mask="url(#hero-mask)">
        <rect width="1200" height="680" fill="url(#hero-dot)" opacity=".53" />
        {Array.from({ length: 130 }, (_, i) => {
          const x = 420 + ((i * 103) % 773),
            y = 40 + ((i * 71) % 582),
            hot = x > 820 && x < 1060 && y > 220 && y < 430
          return (
            <path
              key={i}
              d={
                i % 3 === 0
                  ? `M${x} ${y}v-5m4 5v-9m4 9v-3`
                  : `M${x} ${y}h${4 + (i % 7)}${i % 4 === 0 ? 'm-6 4h6' : ''}`
              }
              stroke={hot ? '#ff5368' : '#797477'}
              opacity={0.25 + (i % 5) * 0.13}
            />
          )
        })}
        {[175, 325, 475].map((y) => (
          <path
            key={y}
            d={`M480 ${y}H1200`}
            stroke="#5d424a"
            strokeDasharray="3 8"
            opacity=".7"
          />
        ))}
        <path
          d="M565 325h135l33-39 25 39h89l16-20 27 20h17l27-70 33 135 25-65h180"
          stroke="#ff5368"
          strokeWidth="1.4"
          fill="none"
          opacity=".64"
        />
      </g>
      <g className="motion-safe:animate-[signal-breathe_5s_ease-in-out_infinite]">
        <path
          d="M881 261v-20h20m100 0h20v20m0 125v20h-20m-100 0h-20v-20"
          stroke="#ff5368"
          strokeWidth="1.4"
          fill="none"
        />
        <path d="M927 324h45m-22-23v45" stroke="#ff5368" opacity=".45" />
        <circle cx="950" cy="324" r="4" fill="#ff5368" />
      </g>
      <text
        x="884"
        y="226"
        fill="#ff8695"
        fontSize="11"
        fontFamily="JetBrains Mono, monospace"
        letterSpacing="2"
      >
        SIGNAL / 003
      </text>
    </svg>
  )
}
const findings = [
  [
    'INC-003',
    'Tickets aren’t being issued',
    'The checkout canary failed while all three containers remained online.',
    'investigating',
  ],
  [
    'INC-002',
    'Ticket provider recovered',
    'An independent checkout confirmed that tickets are being issued again.',
    'recovered',
  ],
  [
    'INC-001',
    'Worker recovery is partial',
    'New orders are moving. Older orders still need operator review.',
    'partial',
  ],
] as const
function Finding() {
  const [index, setIndex] = useState(0)
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = setInterval(
      () => setIndex((n) => (n + 1) % findings.length),
      8000,
    )
    return () => clearInterval(timer)
  }, [])
  const [id, title, text, status] = findings[index]
  return (
    <div className="w-full max-w-[355px] rounded-xl border border-[#3e3235] bg-[#131113] p-4">
      <div className="flex items-center gap-2">
        <span className="grid size-8 place-items-center rounded-md border border-signal/30 bg-signal/10 text-signal">
          <Icon name="mark" />
        </span>
        <div className="text-sm font-medium">Agent finding</div>
        <span
          className={`${mono} rounded border border-strong px-1.5 py-0.5 text-muted`}
        >
          APP
        </span>
        <span className="ml-auto font-mono text-xs text-faint">{id}</span>
      </div>
      <div className="mt-3 border-l border-signal pl-3">
        <div className="text-sm font-semibold">{title}</div>
        <p className="mt-1 text-sm leading-relaxed text-muted">{text}</p>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-1 border-t border-line pt-2">
        <Badge status={status} />
        <button
          aria-label="Next example finding"
          className={`${ghost} !px-2`}
          onClick={() => setIndex((index + 1) % findings.length)}
        >
          {index + 1} / {findings.length}
          <Icon name="chevron" size={13} />
        </button>
      </div>
    </div>
  )
}
function Replay() {
  const [count, setCount] = useState(seedEvents.length)
  const [playing, setPlaying] = useState(false)
  useEffect(() => {
    if (!playing || count >= seedEvents.length) return
    const timer = setTimeout(() => {
      setCount((n) => n + 1)
      if (count + 1 >= seedEvents.length) setPlaying(false)
    }, 550)
    return () => clearTimeout(timer)
  }, [playing, count])
  return (
    <div className={`${panel} grid gap-4 p-4 md:grid-cols-[1fr_1fr] md:p-6`}>
      <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <span className={`${mono} text-muted`}>
            Recorded incident / INC-003
          </span>
          <button
            className={btn}
            onClick={() => {
              if (playing) setPlaying(false)
              else {
                if (count >= seedEvents.length) setCount(1)
                setPlaying(true)
              }
            }}
          >
            <Icon name="reset" />
            {playing
              ? 'Pause'
              : count < seedEvents.length
                ? 'Resume'
                : 'Replay'}
          </button>
        </div>
        <Stepper
          attempt={{
            ...demo.attempt,
            stages: demo.attempt.stages.map((stage, i) =>
              count >= [1, 2, 5, 7, 7][i] ? stage : 'skipped',
            ),
          }}
        />
        <p className="mt-4 text-sm leading-relaxed text-muted">
          This read-only playback shows what the agent observed, what policy
          allowed, and what the canary verified.
        </p>
      </div>
      <Timeline
        events={seedEvents.slice(0, count)}
        live={false}
        offline={false}
      />
    </div>
  )
}
function ModeCards() {
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {modes.map((name, i) => (
        <article className={`${panel} p-5`} key={name}>
          <Eyebrow>0{i + 1} / Mode</Eyebrow>
          <h3 className="mt-4 text-xl">{name}</h3>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {modeCopy[i]}
          </p>
          <div className="mt-5 rounded-md border border-line bg-base px-3 py-2 font-mono text-xs text-muted">
            {modeFlow[i]}
          </div>
        </article>
      ))}
    </div>
  )
}
function FAQ() {
  return (
    <div className="grid gap-6 md:grid-cols-[.65fr_1fr]">
      <Heading kicker="Questions" title="Good to know." />
      <div>
        {faqs.map(([q, a], i) => (
          <details
            key={q}
            open={i === 0 || undefined}
            className="group border-b border-line"
          >
            <summary className="flex min-h-[68px] list-none items-center justify-between gap-3 text-base [&::-webkit-details-marker]:hidden">
              {q}
              <span
                aria-hidden="true"
                className="text-lg text-muted group-open:hidden"
              >
                +
              </span>
              <span
                aria-hidden="true"
                className="hidden text-lg text-muted group-open:inline"
              >
                −
              </span>
            </summary>
            <p className="pb-5 pr-4 text-sm leading-relaxed text-muted">{a}</p>
          </details>
        ))}
      </div>
    </div>
  )
}
const publicLinks = [
  ['Product', '/how-it-works'],
  ['Docs', '/docs'],
  ['Pricing', '/pricing'],
  ['Security', '/security'],
] as const
function Marketing({ path, go }: { path: string; go: Nav }) {
  const [announcement, setAnnouncement] = useState(true)
  const [menu, setMenu] = useState(false)
  const [cookie, setCookie] = useState(false)
  const [annual, setAnnual] = useState(false)
  const home = path === '/'
  return (
    <div className="min-h-screen">
      {announcement && (
        <div className="relative flex min-h-10 items-center justify-center gap-x-2 bg-gradient-to-b from-[#ad2841] to-[#8e1e34] pr-12 pl-3 text-center text-sm">
          <span>Introducing Faultline’s workspace preview.</span>
          <Link
            to="/changelog"
            go={go}
            className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
          >
            Read the post ↗
          </Link>
          <button
            onClick={() => setAnnouncement(false)}
            aria-label="Dismiss announcement"
            className="absolute top-0 right-1 grid size-11 place-items-center rounded hover:bg-black/20"
          >
            <Icon name="x" />
          </button>
        </div>
      )}
      <div className="sticky top-0 z-20 border-b border-line bg-base/85 backdrop-blur">
        <header className="mx-auto flex min-h-16 max-w-[1392px] items-center justify-between gap-3 border-x border-line px-4 md:px-8">
          <Brand go={go} />
          <nav
            aria-label="Product"
            className="hidden items-center gap-1 lg:flex"
          >
            {publicLinks.map(([name, url]) => (
              <Link key={url} to={url} go={go}>
                {name}
              </Link>
            ))}
          </nav>
          <div className="hidden items-center gap-2 sm:flex">
            <Link to="/demo" go={go}>
              Book a demo
            </Link>
            <Link to="/signin" go={go}>
              Sign in
            </Link>
            <Link to="/signup" go={go} className={light}>
              Get started <Icon name="arrow" size={15} />
            </Link>
          </div>
          <button
            className={`${btn} lg:hidden`}
            aria-expanded={menu}
            aria-label="Open navigation"
            onClick={() => setMenu(true)}
          >
            <Icon name="queue" />
          </button>
        </header>
      </div>
      {menu && (
        <Modal title="Explore Faultline" onClose={() => setMenu(false)}>
          <nav className="grid gap-1" aria-label="Mobile navigation">
            {[
              ...publicLinks,
              ['Book a demo', '/demo'],
              ['Sign in', '/signin'],
              ['Get started', '/signup'],
            ].map(([name, url]) => (
              <Link
                key={url}
                to={url}
                go={(p) => {
                  setMenu(false)
                  go(p)
                }}
                className={`${ghost} !justify-start`}
              >
                {name}
              </Link>
            ))}
          </nav>
        </Modal>
      )}
      <main className="mx-auto max-w-[1392px] border-x border-line">
        {home ? (
          <>
            <section className="relative isolate flex min-h-[690px] flex-col justify-center overflow-hidden border-b border-line px-5 pt-16 pb-20 md:px-12 lg:min-h-[720px] lg:px-20">
              <div className="pointer-events-none absolute inset-0 -z-10 opacity-65 lg:opacity-100">
                <HeroArt />
              </div>
              <div className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-r from-base via-base/75 to-transparent lg:via-base/35" />
              <div className="relative z-10 max-w-[790px]">
                <span
                  className={`${mono} inline-flex items-center gap-2 rounded border border-strong bg-base/90 px-2.5 py-1.5 text-muted`}
                >
                  <Icon name="activity" size={14} />
                  Built for reliability teams
                </span>
                <h1 className="mt-6 text-[clamp(2.55rem,5.3vw,5.1rem)] leading-[1.045] tracking-[-.06em]">
                  <span className="block">Your service looks healthy.</span>
                  <span className="block text-[#ababab]">
                    Your customers aren’t getting tickets.
                  </span>
                </h1>
                <p className="mt-6 max-w-[470px] text-base leading-relaxed text-muted sm:text-lg">
                  Faultline notices silent failures, fixes them within policy,
                  and proves the customer journey works again.
                </p>
                <div className="mt-7 flex flex-wrap items-center gap-2">
                  <Link to="/signup" go={go} className={light}>
                    Get started <Icon name="arrow" size={16} />
                  </Link>
                  <Link to="/demo" go={go}>
                    Book a demo ↗
                  </Link>
                </div>
              </div>
              <div className="relative mt-8 lg:absolute lg:right-9 lg:bottom-[66px] lg:w-[320px] xl:right-14 xl:w-[355px]">
                <Finding />
              </div>
              <div className="absolute inset-x-0 bottom-0 flex min-h-11 items-center justify-between gap-2 border-t border-line bg-base/80 px-5 md:px-12 lg:px-20">
                <span className={`${mono} flex items-center gap-2 text-muted`}>
                  <Icon name="radar" size={14} />
                  Customer journey monitor
                </span>
                <span className={`${mono} hidden text-muted sm:inline`}>
                  Detect <span className="mx-1 text-signal">/</span> Resolve{' '}
                  <span className="mx-1 text-signal">/</span> Verify
                </span>
              </div>
            </section>
            <section className={section}>
              <div className="grid gap-5 lg:grid-cols-[.8fr_1fr] lg:items-center">
                <Heading
                  kicker="01 / The problem"
                  title="The silent failure."
                  text="Uptime can look perfect while the workflow your customers rely on is broken. Faultline watches the transaction, not just the process."
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className={`${panel} p-5`}>
                    <Eyebrow>Infrastructure</Eyebrow>
                    {['shop', 'worker', 'provider'].map((x) => (
                      <div
                        key={x}
                        className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-2 font-mono text-sm"
                      >
                        {x}
                        <span className="text-good">● Running</span>
                      </div>
                    ))}
                  </div>
                  <div className={`${panel} relative overflow-hidden p-5`}>
                    <div className="pointer-events-none absolute inset-0 opacity-50">
                      <Matrix id="silent" />
                    </div>
                    <div className="relative">
                      <Eyebrow>Customer journey</Eyebrow>
                      <div className="mt-9">
                        <Badge status="failing" />
                      </div>
                      <p className="mt-3 text-sm text-muted">
                        Checkout completed.
                        <br />
                        No ticket issued.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </section>
            <Tour go={go} />
            <section className={section}>
              <Heading
                kicker="07 / Product access"
                title="Choose how you evaluate Faultline."
                text="Explore the demo now. Paid plans, limits, and billing aren’t available in this preview."
              />
              <Link to="/pricing" go={go} className={btn}>
                Explore plans <Icon name="arrow" />
              </Link>
            </section>
            <section className={section}>
              <FAQ />
            </section>
            <section className={`${section} relative isolate overflow-hidden`}>
              <div className="pointer-events-none absolute inset-0 -z-10 opacity-40">
                <HeroArt />
              </div>
              <Heading
                kicker="Get started"
                title="Find the failure behind the green lights."
              />
              <Link to="/app" go={go} className={light}>
                Open the Control Room <Icon name="arrow" />
              </Link>
            </section>
          </>
        ) : path === '/how-it-works' ? (
          <>
            <section className={section}>
              <Heading
                kicker="Product tour"
                title="From failure to verified recovery."
                text="Follow an incident through the same steps the agent uses in the Control Room."
              />
              <Link to="/app" go={go} className={light}>
                Open Control Room <Icon name="arrow" />
              </Link>
            </section>
            <Tour go={go} />
          </>
        ) : path === '/pricing' ? (
          <>
            <section className={section}>
              <Heading
                kicker="Plans"
                title="Plans for every stage of adoption."
                text="These plan names describe intended offerings. Prices, limits, and checkout are not available yet."
              />
              <div
                className="mb-4 flex gap-2"
                role="group"
                aria-label="Billing period"
              >
                {['Monthly', 'Annual'].map((x, i) => (
                  <button
                    key={x}
                    aria-pressed={annual === !!i}
                    className={annual === !!i ? light : btn}
                    onClick={() => setAnnual(!!i)}
                  >
                    {x}
                  </button>
                ))}
              </div>
              <div className="grid gap-3 md:grid-cols-3">
                {['Starter', 'Team', 'Enterprise'].map((name, i) => (
                  <article className={`${panel} p-5`} key={name}>
                    <Eyebrow>
                      {annual ? 'Annual' : 'Monthly'} plan preview
                    </Eyebrow>
                    <h2 className="mt-4 text-2xl">{name}</h2>
                    <p className="mt-2 mb-5 text-sm text-muted">
                      {
                        [
                          'Try the incident workflow.',
                          'Coordinate operational reviews.',
                          'Evaluate governance requirements.',
                        ][i]
                      }
                    </p>
                    <Link
                      to={i === 2 ? '/demo' : '/app'}
                      go={go}
                      className={btn}
                    >
                      {i === 2 ? 'Talk to us' : 'Explore demo'}
                    </Link>
                  </article>
                ))}
              </div>
              <div className="mt-6">
                <Table
                  cols={['Feature', 'Starter', 'Team', 'Enterprise']}
                  rows={[
                    'Control Room',
                    'Workspace roles',
                    'Invoice billing',
                  ].map((x, i) => [
                    x,
                    i === 0 ? 'Demo available' : 'Not available',
                    'Not finalized',
                    'Not finalized',
                  ])}
                />
              </div>
            </section>
            <section className={section}>
              <FAQ />
            </section>
          </>
        ) : (
          <section className={section}>
            <Heading
              kicker="Faultline"
              title={
                path === '/docs'
                  ? 'Documentation'
                  : path === '/security'
                    ? 'Security & trust'
                    : path === '/changelog'
                      ? 'Workspace preview'
                      : path === '/demo'
                        ? 'See Faultline in action.'
                        : path === '/status'
                          ? 'Service status'
                          : path === '/legal/privacy'
                            ? 'Privacy'
                            : path === '/legal/dpa'
                              ? 'Data processing agreement'
                              : path === '/legal/terms'
                                ? 'Terms'
                                : 'Page not found.'
              }
              text={
                path === '/security'
                  ? 'This preview has no production identity, encrypted secret store, or tenant isolation. Use only non-sensitive sandbox data.'
                  : path === '/changelog'
                    ? 'The workspace preview adds a product tour, setup checklist, connection tests, and management screens.'
                    : path === '/demo'
                      ? 'Watch a recorded incident or open the interactive sandbox. Hosted demo booking is not configured.'
                      : path === '/docs'
                        ? 'External documentation isn’t configured. The product tour and Connectivity Manager cover the current workflow and local API checks.'
                        : 'A hosted version of this page has not been published.'
              }
            />
            {path === '/demo' ? (
              <Replay />
            ) : (
              <Link to="/how-it-works" go={go} className={btn}>
                View the product tour <Icon name="arrow" />
              </Link>
            )}
          </section>
        )}
      </main>
      <footer className="mx-auto max-w-[1392px] border-x border-line px-5 py-9 md:px-12 lg:px-20">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {[
            ['Product', 'Product tour|/how-it-works', 'Pricing|/pricing'],
            ['Resources', 'Docs|/docs', 'Changelog|/changelog'],
            ['Company', 'Security|/security', 'Status|/status'],
            [
              'Legal',
              'Privacy|/legal/privacy',
              'Terms|/legal/terms',
              'DPA|/legal/dpa',
            ],
          ].map(([title, ...links]) => (
            <div key={title}>
              <div className={`${mono} mb-2 text-white`}>{title}</div>
              {links.map((item) => {
                const [text, url] = item.split('|')
                return (
                  <div key={url}>
                    <Link to={url} go={go} className={`${ghost} !px-0`}>
                      {text}
                    </Link>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4 text-sm text-muted">
          <span>© {new Date().getFullYear()} Faultline</span>
          <button className={ghost} onClick={() => setCookie(true)}>
            Cookie settings
          </button>
        </div>
      </footer>
      {cookie && (
        <Modal title="Cookie settings" onClose={() => setCookie(false)}>
          <p className="text-sm text-muted">
            This preview does not use analytics or marketing cookies. Onboarding
            progress is kept only for this browser tab.
          </p>
          <button className={`${btn} mt-4`} onClick={() => setCookie(false)}>
            Done
          </button>
        </Modal>
      )}
    </div>
  )
}
function Tour({ go }: { go: Nav }) {
  return (
    <>
      <section className={section}>
        <Heading
          kicker="02 / How it works"
          title="Detect, act, and prove it."
        />
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            [
              'Connect',
              'Watch an actual customer workflow alongside infrastructure health.',
              'activity',
            ],
            [
              'Detect',
              'Spot repeated canary failures even when containers are running.',
              'radar',
            ],
            [
              'Fix safely',
              'Apply guardrails and request operator approval when needed.',
              'shield',
            ],
            [
              'Prove it',
              'Run an independent canary before declaring recovery.',
              'check',
            ],
          ].map(([title, text, icon]) => (
            <div
              key={title}
              className={`${panel} relative isolate overflow-hidden p-6`}
            >
              <div className="absolute inset-y-0 right-0 -z-10 w-1/2 opacity-45">
                <Matrix id={`tour-${icon}`} danger={icon === 'radar'} />
              </div>
              <Icon name={icon} size={22} />
              <h3 className="mt-4 text-xl">{title}</h3>
              <p className="mt-2 text-sm text-muted">{text}</p>
            </div>
          ))}
        </div>
      </section>
      <section className={section}>
        <Heading kicker="03 / Safety modes" title="Autonomy is a choice." />
        <ModeCards />
      </section>
      <section className={section}>
        <Heading
          kicker="04 / Recorded demo"
          title="Watch a real workflow play out."
          text="An illustrative incident from the Faultline sandbox. Replay it without connecting any services."
        />
        <Replay />
      </section>
      <section className={section}>
        <Heading
          kicker="05 / Policy & safety"
          title="Policy gates the action. The verifier decides."
          text="These eight example rules illustrate guardrails. They are not claims about a connected agent’s configuration."
        />
        <Table cols={['Rule', 'Name', 'Effect', 'Example']} rows={rules} />
      </section>
      <section className={section}>
        <Heading
          kicker="06 / Integrations"
          title="Connect the services you run."
        />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[
            'Agent API',
            'Chaos API',
            'Shop API',
            'Provider API',
            'Gemini',
            'Slack',
            'Email',
            'Webhooks',
          ].map((x, i) => (
            <div
              key={x}
              className={`${panel} flex flex-wrap items-center justify-between gap-2 p-4`}
            >
              <span>{x}</span>
              <span className={`${mono} ${i < 4 ? 'text-good' : 'text-muted'}`}>
                {i < 4 ? 'Connection test' : 'Coming soon'}
              </span>
            </div>
          ))}
        </div>
        <Link to="/app/connections" go={go} className={`${btn} mt-5`}>
          Open connections <Icon name="arrow" />
        </Link>
      </section>
    </>
  )
}
function Table({ cols, rows }: { cols: string[]; rows: ReactNode[][] }) {
  return (
    <div className={`${panel} overflow-x-auto`}>
      <table className="w-full text-left text-sm">
        <thead className="bg-raised text-muted">
          <tr>
            {cols.map((c) => (
              <th
                key={c}
                scope="col"
                className="px-4 py-3 font-medium whitespace-nowrap"
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-line">
              {row.map((cell, j) => (
                <td key={j} className="px-4 py-3">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && (
        <p className="px-4 py-5 text-sm text-muted">No results to show.</p>
      )}
    </div>
  )
}

const wizard = [
  'Workspace',
  'Connect agent',
  'Connect system',
  'LLM',
  'Safety',
  'Notify & finish',
]
const help = [
  'Name the workspace used in this preview.',
  'Verify that the Agent API can report its current state.',
  'Check the services that handle the customer journey.',
  'Review which model the agent uses and whether it is healthy.',
  'Choose the default policy for human review.',
  'Review the connection checks before opening your Control Room.',
]
const serviceNames = [
  'Agent API',
  'Chaos API',
  'Shop API',
  'Provider API',
  'LLM',
  'Slack',
  'Email',
  'Webhook',
]
type Check = {
  status: 'Connected' | 'Degraded' | 'Disconnected' | 'Not configured'
  at: number
  ms?: number
  detail: string
  payload?: Record<string, unknown>
}
type Draft = {
  name: string
  timezone: string
  size: string
  mode: string
  timeout: string
  attempts: string
  model: string
  email: string
  complete: boolean
  progress: number
  stepThrough: boolean
  canaryUrl: string
  interval: string
  suppression: string
}
const initial: Draft = {
  name: 'Ticket Operations',
  timezone: 'UTC',
  size: '',
  mode: 'Shadow',
  timeout: '75',
  attempts: '3',
  model: 'gemini-2.5-flash',
  email: '',
  complete: false,
  progress: 1,
  stepThrough: false,
  canaryUrl: '',
  interval: '30',
  suppression: '60',
}
const endpoints = [
  '/api/agent',
  '/api/chaos',
  'http://localhost:8000',
  'http://localhost:8001',
]
function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm text-muted">
      {name}
      {children}
    </label>
  )
}
function Select({
  value,
  set,
  items,
  name,
}: {
  value: string
  set: (value: string) => void
  items: string[]
  name?: string
}) {
  return (
    <select
      aria-label={name}
      className={field}
      value={value}
      onChange={(e) => set(e.target.value)}
    >
      {items.map((x) => (
        <option key={x}>{x}</option>
      ))}
    </select>
  )
}
function PreviewNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-line bg-raised px-4 py-3 text-sm leading-relaxed text-muted">
      <span className="font-medium text-white">Preview · </span>
      {children}
    </p>
  )
}
function Auth({ path, go }: { path: string; go: Nav }) {
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const name = (
    {
      '/signin': 'Sign in',
      '/signup': 'Create your workspace',
      '/forgot': 'Forgot password?',
      '/reset': 'Reset password',
      '/verify-email': 'Verify your email',
      '/sso': 'Single sign-on',
    } as Record<string, string>
  )[path]
  const isPassword = ['/signin', '/signup', '/reset'].includes(path)
  const strength =
    Number(password.length >= 8) +
    Number(password.length >= 12) +
    Number(/[A-Z]/.test(password) && /\d/.test(password))
  return (
    <div className="relative isolate grid min-h-screen place-items-center px-4 py-16">
      <div className="absolute inset-0 -z-10 overflow-hidden opacity-65">
        <HeroArt />
      </div>
      <main className={`${panel} w-full max-w-[420px] p-6 sm:p-8`}>
        <Brand go={go} />
        <div className="mt-6">
          <Heading
            kicker="Workspace access"
            title={name}
            text="Authentication isn’t connected. Use preview data, not real credentials."
          />
        </div>
        {path !== '/verify-email' && (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              setPassword('')
              setMessage(
                'No credentials were sent. Authentication requires a backend.',
              )
            }}
          >
            <Field name="Email">
              <input
                className={field}
                type="email"
                required
                placeholder="operator@example.com"
                autoComplete="off"
              />
            </Field>
            {isPassword && (
              <Field name="Example password">
                <input
                  className={field}
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="off"
                />
              </Field>
            )}
            {path === '/signup' && password && (
              <div className="flex items-center gap-2 text-sm text-muted">
                <progress
                  max={3}
                  value={strength}
                  className="w-24 accent-good"
                  aria-label="Password strength"
                />
                <span>{['Too short', 'Weak', 'Fair', 'Strong'][strength]}</span>
              </div>
            )}
            <button className={btn}>
              {path === '/forgot' ? 'Preview reset request' : 'Preview form'}
            </button>
          </form>
        )}
        {message && (
          <p role="status" className="mt-3 text-sm text-warn">
            {message}
          </p>
        )}
        <Link
          to={path === '/signup' ? '/onboarding/1' : '/app'}
          go={go}
          className={`${light} mt-4 w-full`}
        >
          {path === '/signup' ? 'Start preview setup' : 'Open demo workspace'}
          <Icon name="arrow" />
        </Link>
        <div className="mt-4 flex flex-wrap gap-1">
          {[
            ['Sign in', '/signin'],
            ['Get started', '/signup'],
            ['Forgot password', '/forgot'],
            ['SSO', '/sso'],
          ]
            .filter(([, url]) => url !== path)
            .map(([x, url]) => (
              <Link key={url} to={url} go={go}>
                {x}
              </Link>
            ))}
        </div>
      </main>
    </div>
  )
}
function Status({ value }: { value: Check['status'] }) {
  const color =
    value === 'Connected'
      ? 'text-good'
      : value === 'Degraded'
        ? 'text-warn'
        : value === 'Disconnected'
          ? 'text-signal'
          : 'text-muted'
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line px-2 py-1 text-xs ${color}`}
    >
      <Icon
        size={13}
        name={
          value === 'Connected'
            ? 'check'
            : value === 'Not configured'
              ? 'dash'
              : 'warning'
        }
      />
      {value}
    </span>
  )
}
function ConnectionResult({ check }: { check?: Check }) {
  if (!check)
    return <p className="text-sm text-muted">No check has been run.</p>
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Status value={check.status} />
        {check.ms != null && (
          <span className="font-mono text-xs text-muted">{check.ms} ms</span>
        )}
      </div>
      <p className="break-words text-sm text-muted">{check.detail}</p>
    </div>
  )
}
type Connectivity = {
  urls: string[]
  setUrl: (id: number, url: string) => void
  checks: Check[][]
  testing: number[]
  test: (id: number) => Promise<void>
  disable: (id: number) => void
}
function Onboard({
  path,
  go,
  draft,
  update,
  net,
}: {
  path: string
  go: Nav
  draft: Draft
  update: (p: Partial<Draft>) => void
  net: Connectivity
}) {
  const step = Math.min(6, Math.max(1, Number(path.split('/')[2]) || 1))
  const [confirm, setConfirm] = useState(false)
  const agent = net.checks[0].at(-1)
  const agentOk = agent?.status === 'Connected' || agent?.status === 'Degraded'
  const canContinue = step !== 2 || agentOk
  function next(e: FormEvent) {
    e.preventDefault()
    if (!canContinue || (step === 5 && draft.mode === 'Autonomous' && !confirm))
      return
    update(
      step === 6
        ? { complete: true }
        : { progress: Math.max(draft.progress, step + 1) },
    )
    go(step === 6 ? '/app' : `/onboarding/${step + 1}`)
  }
  return (
    <div className="mx-auto min-h-screen max-w-[1200px] border-x border-line">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-7">
        <Brand go={go} />
        <Link to="/app" go={go}>
          Open demo workspace <Icon name="arrow" />
        </Link>
      </header>
      <main className="p-4 sm:p-8 lg:p-12">
        <div className="mb-8">
          <div className="mb-3 flex flex-wrap justify-between gap-2">
            <Eyebrow>Workspace setup</Eyebrow>
            <span className={`${mono} text-muted`}>Step {step} / 6</span>
          </div>
          <progress
            className="block h-1.5 w-full accent-signal"
            max={6}
            value={step}
            aria-label="Setup progress"
          />
          <div className="mt-3 grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-6">
            {wizard.map((name, i) => (
              <button
                key={name}
                type="button"
                disabled={i + 1 > draft.progress}
                aria-current={step === i + 1 ? 'step' : undefined}
                onClick={() => go(`/onboarding/${i + 1}`)}
                className={`${ghost} ${step === i + 1 ? '!bg-raised !text-white' : ''} disabled:text-faint`}
              >
                {i + 1}. {name}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-5 md:grid-cols-[.7fr_1fr] lg:gap-10">
          <div>
            <Heading
              kicker={`0${step} / Setup`}
              title={wizard[step - 1]}
              text={help[step - 1]}
            />
            <div className="relative h-32 overflow-hidden rounded-xl border border-line">
              <Matrix id="setup" />
            </div>
            <p className="mt-3 text-sm text-muted">
              Progress is saved in this browser tab. No account or workspace is
              created on a server.
            </p>
          </div>
          <form
            className={`${panel} grid content-start gap-4 p-4 sm:p-6`}
            onSubmit={next}
          >
            {step === 1 && (
              <>
                <Field name="Workspace name">
                  <input
                    className={field}
                    required
                    value={draft.name}
                    onChange={(e) => update({ name: e.target.value })}
                  />
                </Field>
                <Field name="Timezone">
                  <Select
                    value={draft.timezone}
                    set={(timezone) => update({ timezone })}
                    items={[
                      'UTC',
                      'America/New_York',
                      'America/Los_Angeles',
                      'Europe/London',
                      'Europe/Berlin',
                      'Asia/Singapore',
                      'Australia/Sydney',
                    ]}
                  />
                </Field>
                <Field name="Team size (optional)">
                  <input
                    className={field}
                    min={1}
                    type="number"
                    value={draft.size}
                    onChange={(e) => update({ size: e.target.value })}
                  />
                </Field>
              </>
            )}
            {(step === 2 || step === 3) &&
              (step === 2 ? [0] : [2, 3]).map((i) => (
                <div
                  key={i}
                  className="grid gap-2 rounded-lg border border-line p-3"
                >
                  <Field name={`${serviceNames[i]} URL`}>
                    <input
                      className={field}
                      type="url"
                      value={net.urls[i]}
                      onChange={(e) => net.setUrl(i, e.target.value)}
                    />
                  </Field>
                  <button
                    type="button"
                    className={`${btn} w-fit`}
                    disabled={net.testing.includes(i)}
                    onClick={() => void net.test(i)}
                  >
                    {net.testing.includes(i) ? 'Testing…' : 'Test connection'}
                  </button>
                  <ConnectionResult check={net.checks[i].at(-1)} />
                </div>
              ))}
            {step === 3 && (
              <>
                <p className="text-sm text-muted">
                  Detected containers:{' '}
                  {Array.isArray(agent?.payload?.containers)
                    ? agent.payload.containers
                        .map((c: { name?: string }) => c.name)
                        .filter(Boolean)
                        .join(', ') || 'None'
                    : 'Connect the agent first'}
                </p>
                <PreviewNote>
                  A live checkout is not sent in this preview. Test with a
                  sandbox Shop API before production use.
                </PreviewNote>
              </>
            )}
            {step === 4 && (
              <>
                <Field name="Provider">
                  <input className={field} value="Gemini" readOnly />
                </Field>
                <Field name="Model">
                  <input
                    className={field}
                    value={draft.model}
                    onChange={(e) => update({ model: e.target.value })}
                  />
                </Field>
                <p className="text-sm text-muted">
                  Agent status:{' '}
                  {agent?.payload?.llm_ok === true
                    ? 'LLM available'
                    : agent?.payload?.llm_ok === false
                      ? 'LLM unavailable'
                      : 'Not checked'}
                </p>
                <PreviewNote>
                  Do not enter an API key here. Encrypted storage and key tests
                  are not implemented. If the LLM fails, incidents escalate to a
                  human.
                </PreviewNote>
              </>
            )}
            {step === 5 && (
              <>
                <Field name="Starting mode">
                  <Select
                    value={draft.mode}
                    set={(mode) => {
                      update({ mode })
                      setConfirm(false)
                    }}
                    items={modes}
                  />
                </Field>
                <p className="text-sm text-muted">
                  {modeCopy[modes.indexOf(draft.mode)]} Shadow is recommended
                  for the first week.
                </p>
                {draft.mode === 'Autonomous' && (
                  <label className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={confirm}
                      onChange={(e) => setConfirm(e.target.checked)}
                    />
                    I understand the agent may act without approval.
                  </label>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field name="Approval timeout (s)">
                    <input
                      className={field}
                      type="number"
                      min={1}
                      value={draft.timeout}
                      onChange={(e) => update({ timeout: e.target.value })}
                      required
                    />
                  </Field>
                  <Field name="Max heal attempts">
                    <input
                      className={field}
                      type="number"
                      min={1}
                      value={draft.attempts}
                      onChange={(e) => update({ attempts: e.target.value })}
                      required
                    />
                  </Field>
                </div>
                <details>
                  <summary className="min-h-11 text-sm">
                    Review example rules R1–R8
                  </summary>
                  <Table
                    cols={['Rule', 'Name', 'Action']}
                    rows={rules.map((x) => x.slice(0, 3))}
                  />
                </details>
              </>
            )}
            {step === 6 && (
              <>
                <Field name="Example notification email (optional)">
                  <input
                    className={field}
                    type="email"
                    value={draft.email}
                    onChange={(e) => update({ email: e.target.value })}
                    placeholder="operator@example.com"
                  />
                </Field>
                <PreviewNote>
                  No notifications will be sent. Setup preferences aren’t
                  applied to a live agent.
                </PreviewNote>
                <ul className="grid gap-2 text-sm text-muted">
                  {serviceNames.slice(0, 5).map((x, i) => (
                    <li key={x} className="flex justify-between gap-2">
                      {x}
                      <Status
                        value={net.checks[i].at(-1)?.status || 'Not configured'}
                      />
                    </li>
                  ))}
                </ul>
                <Link to="/app/chaos" go={go} className={btn}>
                  Run a practice incident
                </Link>
              </>
            )}
            <div className="flex flex-wrap justify-between gap-2 border-t border-line pt-4">
              {step > 1 ? (
                <Link to={`/onboarding/${step - 1}`} go={go} className={btn}>
                  Back
                </Link>
              ) : (
                <span />
              )}
              <button
                type="submit"
                className={light}
                disabled={
                  !canContinue ||
                  (step === 5 && draft.mode === 'Autonomous' && !confirm)
                }
              >
                {step === 6 ? 'Open Control Room' : 'Continue'}{' '}
                <Icon name="arrow" />
              </button>
            </div>
          </form>
        </div>
      </main>
    </div>
  )
}

function Connections({
  net,
  snapshot,
  core,
}: {
  net: Connectivity
  snapshot: CoreSnapshot
  core: (action: string) => void
}) {
  const [selected, setSelected] = useState<number>()
  const recent = serviceNames.map((_, i) => net.checks[i].at(-1))
  const healthy = recent.filter((c) => c?.status === 'Connected').length
  const times = recent.flatMap((c) => (c?.ms === undefined ? [] : [c.ms]))
  return (
    <>
      <Heading
        kicker="Workspace / Connections"
        title="Connectivity manager"
        text="Check service health from this browser. No endpoints or secrets are stored on a server."
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {[
          ['Services up', `${healthy} / ${serviceNames.length}`],
          [
            'Average latency',
            times.length
              ? `${Math.round(times.reduce((sum, n) => sum + n, 0) / times.length)} ms`
              : '—',
          ],
          ['Latest incident', snapshot.state.incidents[0]?.id || 'None'],
        ].map(([x, v]) => (
          <div className={`${panel} p-4`} key={x}>
            <div className={`${mono} text-muted`}>{x}</div>
            <div className="mt-2 text-2xl">{v}</div>
          </div>
        ))}
      </div>
      {recent.some((c) => c?.status === 'Disconnected') && (
        <div className="mb-4">
          <PreviewNote>
            Some services couldn’t be reached. Open a connection to review the
            error and retry.
          </PreviewNote>
        </div>
      )}
      <button className={`${btn} mb-4`} onClick={() => core('connect')}>
        <Icon name="activity" />
        Connect Control Room APIs
      </button>
      <Table
        cols={[
          'Service',
          'URL / target',
          'Status',
          'Latency',
          'Last checked',
          'Actions',
        ]}
        rows={serviceNames.map((x, i) => [
          <button
            className={`${ghost} !px-0 !text-white`}
            onClick={() => setSelected(i)}
          >
            {x}
          </button>,
          <span className="break-all font-mono text-xs text-muted">
            {i < 4 ? net.urls[i] || '—' : '—'}
          </span>,
          <Status value={recent[i]?.status || 'Not configured'} />,
          recent[i]?.ms == null ? '—' : `${recent[i]?.ms} ms`,
          recent[i] ? new Date(recent[i]!.at).toLocaleTimeString() : '—',
          <div className="flex gap-1">
            {i < 4 && (
              <button
                className={ghost}
                disabled={net.testing.includes(i)}
                onClick={() => void net.test(i)}
              >
                {net.testing.includes(i) ? 'Testing…' : 'Test'}
              </button>
            )}
            <button className={ghost} onClick={() => setSelected(i)}>
              {i < 4 ? 'Edit' : 'Details'}
            </button>
          </div>,
        ])}
      />
      {selected !== undefined && (
        <Modal
          title={serviceNames[selected]}
          onClose={() => setSelected(undefined)}
        >
          <div className="grid gap-3">
            {selected < 4 ? (
              <>
                <Field name="Browser-accessible URL">
                  <input
                    className={field}
                    type="url"
                    value={net.urls[selected]}
                    onChange={(e) => net.setUrl(selected, e.target.value)}
                  />
                </Field>
                <div className="flex gap-2">
                  <button
                    className={btn}
                    disabled={net.testing.includes(selected)}
                    onClick={() => void net.test(selected)}
                  >
                    Test connection
                  </button>
                  <button className={btn} onClick={() => net.disable(selected)}>
                    Disable
                  </button>
                </div>
              </>
            ) : (
              <PreviewNote>
                Configuration and secret rotation require a backend.
              </PreviewNote>
            )}
            <ConnectionResult check={recent[selected]} />
            <h3 className="text-base">Last 20 health checks</h3>
            <ul className="max-h-40 space-y-2 overflow-auto">
              {net.checks[selected]
                .slice()
                .reverse()
                .map((c) => (
                  <li
                    key={c.at}
                    className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted"
                  >
                    <time>{new Date(c.at).toLocaleTimeString()}</time>
                    <Status value={c.status} />
                  </li>
                ))}
            </ul>
          </div>
        </Modal>
      )}
    </>
  )
}
function Incidents({
  snapshot,
  path,
  go,
  flash,
}: {
  snapshot: CoreSnapshot
  path: string
  go: Nav
  flash: (s: string) => void
}) {
  const [filter, setFilter] = useState('All statuses')
  const [q, setQ] = useState('')
  const [day, setDay] = useState('')
  const [tab, setTab] = useState('Brief')
  const id = path.split('/')[3]
  const i = snapshot.state.incidents.find((x) => x.id === id)
  const findings = snapshot.state.incidents.filter(
    (x) =>
      (filter === 'All statuses' || x.status === filter.toLowerCase()) &&
      `${x.id} ${x.trigger}`.toLowerCase().includes(q.toLowerCase()) &&
      (!day ||
        new Date(x.first_failure * 1000).toLocaleDateString('sv-SE') === day),
  )
  const elapsed = (start: number, end?: number) =>
    end ? `${Math.floor((end - start) / 60)}m ${(end - start) % 60}s` : '—'
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      flash('Copied to clipboard.')
    } catch {
      flash('Clipboard unavailable. Copy manually from the page.')
    }
  }
  if (id)
    return (
      <>
        <Link to="/app/incidents" go={go}>
          ← All incidents
        </Link>
        {i ? (
          <>
            <Heading kicker={i.id} title={i.trigger} />
            <div className="mb-4 flex flex-wrap gap-2">
              <Badge status={i.status} />
              <button
                className={btn}
                onClick={() => void copy(`${i.id} · ${i.trigger}\n${i.brief}`)}
              >
                Copy report
              </button>
              <button className={btn} onClick={() => void copy(location.href)}>
                Copy local link
              </button>
            </div>
            <div
              role="group"
              aria-label="Incident views"
              className="mb-4 flex flex-wrap gap-2"
            >
              {['Brief', 'Timeline', 'Attempts', 'Handoff', 'Replays'].map(
                (x) => (
                  <button
                    aria-pressed={tab === x}
                    className={tab === x ? light : btn}
                    onClick={() => setTab(x)}
                    key={x}
                  >
                    {x}
                  </button>
                ),
              )}
            </div>
            {tab === 'Timeline' ? (
              i.id === snapshot.state.incidents[0]?.id ? (
                <Timeline
                  events={snapshot.events}
                  live={snapshot.live && snapshot.connected}
                  offline={snapshot.live && !snapshot.connected}
                />
              ) : (
                <PreviewNote>
                  No recorded event stream is available for this incident.
                </PreviewNote>
              )
            ) : tab === 'Attempts' ? (
              i.id === snapshot.state.incidents[0]?.id ? (
                <Stepper attempt={snapshot.state.attempt} />
              ) : (
                <PreviewNote>
                  No attempt data is available for this incident.
                </PreviewNote>
              )
            ) : (
              <div className={`${panel} space-y-2 p-5 text-sm text-muted`}>
                {tab === 'Brief' ? (
                  <>
                    <p>{i.brief}</p>
                    <p>
                      Time to resolution: {elapsed(i.first_failure, i.ended)}
                    </p>
                  </>
                ) : tab === 'Handoff' ? (
                  <>
                    <p>{i.hypothesis || 'No handoff was recorded.'}</p>
                    {i.evidence?.map((x) => (
                      <p key={x}>• {x}</p>
                    ))}
                    {i.steps?.map((x) => (
                      <p key={x}>→ {x}</p>
                    ))}
                  </>
                ) : (
                  <>
                    <p>
                      {i.proposed_replays?.length
                        ? i.proposed_replays.map((x) => x.title).join(', ')
                        : 'No proposed replays.'}
                    </p>
                    <Link to="/app" go={go}>
                      Review in Control Room
                    </Link>
                  </>
                )}
              </div>
            )}
          </>
        ) : (
          <PreviewNote>
            That incident isn’t available in this session.
          </PreviewNote>
        )}
      </>
    )
  return (
    <>
      <Heading
        kicker="Workspace / Incidents"
        title="Incident history"
        text="Find customer-journey failures and review what the agent observed, attempted, and verified."
      />
      <div className="mb-4 grid gap-2 sm:grid-cols-3">
        <input
          className={field}
          aria-label="Search incidents"
          placeholder="Search ID or trigger…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Select
          name="Filter by status"
          items={[
            'All statuses',
            'Investigating',
            'Recovered',
            'Partial',
            'Escalated',
          ]}
          value={filter}
          set={setFilter}
        />
        <input
          className={field}
          type="date"
          aria-label="Incident date"
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
      </div>
      <Table
        cols={['ID', 'Status', 'Trigger', 'Opened', 'Time to resolution']}
        rows={findings.map((x) => [
          <Link
            className={`${ghost} !px-0 !text-white`}
            key={x.id}
            to={`/app/incidents/${x.id}`}
            go={go}
          >
            {x.id} ↗
          </Link>,
          <Badge status={x.status} />,
          x.trigger,
          new Date(x.first_failure * 1000).toLocaleString(),
          elapsed(x.first_failure, x.ended),
        ])}
      />
      <p className="mt-4 text-sm text-muted">
        Server exports and cross-workspace sharing are not available in this
        preview.
      </p>
    </>
  )
}

type Audit = { what: string; at: number }
function Management({
  path,
  draft,
  update,
  snapshot,
  auditLog,
  record,
  flash,
}: {
  path: string
  draft: Draft
  update: (p: Partial<Draft>) => void
  snapshot: CoreSnapshot
  auditLog: Audit[]
  record: (what: string) => void
  flash: (s: string) => void
}) {
  const [editing, setEditing] = useState<Draft>(draft)
  const [rule, setRule] = useState<string[]>()
  const [query, setQuery] = useState('')
  const [notify, setNotify] = useState(['Incident opened', 'Approval needed'])
  const [confirm, setConfirm] = useState(false)
  const [typed, setTyped] = useState('')
  const dirty = JSON.stringify(draft) !== JSON.stringify(editing)
  const edit = (p: Partial<Draft>) => setEditing((x) => ({ ...x, ...p }))
  const save = () => {
    update(editing)
    record(
      path === '/app/agent'
        ? 'Agent preview preferences saved'
        : 'Workspace preview preferences saved',
    )
    flash('Saved for this browser tab.')
    setConfirm(false)
  }
  if (path === '/app/policies')
    return (
      <>
        <Heading
          kicker="Workspace / Policies"
          title="Policy rules"
          text="Changes to policy never apply mid-incident."
        />
        <div className="mb-4">
          <PreviewNote>
            The examples below are design defaults, not live enforceable policy.
            Editing, versioning and runtime role checks require a backend.
          </PreviewNote>
        </div>
        <Table
          cols={['ID', 'Name', 'Action', 'Example']}
          rows={rules.map((r) => [
            <button className={ghost} key={r[0]} onClick={() => setRule(r)}>
              {r[0]} ↗
            </button>,
            ...r.slice(1),
          ])}
        />
        {rule && (
          <Modal
            title={`${rule[0]} · ${rule[1]}`}
            onClose={() => setRule(undefined)}
          >
            <p className="mb-2 font-mono text-sm text-warn">{rule[2]}</p>
            <p className="text-sm text-muted">{rule[3]}</p>
          </Modal>
        )}
      </>
    )
  if (path === '/app/agent' || path === '/app/settings') {
    const agent = path === '/app/agent'
    return (
      <>
        <Heading
          kicker={agent ? 'Workspace / Agent' : 'Workspace / Settings'}
          title={agent ? 'Agent settings' : 'Workspace settings'}
          text={
            agent
              ? 'Review the current agent and draft your preferred operating settings.'
              : 'Manage this workspace’s display preferences for the preview.'
          }
        />
        {agent && (
          <div className="mb-4">
            <ModeCards />
          </div>
        )}
        <form
          className={`${panel} grid gap-4 p-4 sm:p-6`}
          onSubmit={(e) => {
            e.preventDefault()
            if (
              agent &&
              modes.indexOf(editing.mode) > modes.indexOf(draft.mode)
            )
              setConfirm(true)
            else save()
          }}
        >
          {agent ? (
            <>
              <div>
                <PreviewNote>{`Current ${snapshot.live ? 'connected' : 'demo'} agent: ${snapshot.state.mode} · ${snapshot.state.llm} · ${snapshot.state.approval_timeout_s}s timeout. Saving below changes only preview preferences.`}</PreviewNote>
              </div>
              <Field name="Starting mode">
                <Select
                  value={editing.mode}
                  set={(mode) => edit({ mode })}
                  items={modes}
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ['Approval timeout (s)', 'timeout'],
                    ['Maximum attempts', 'attempts'],
                    ['Canary interval (s)', 'interval'],
                    ['Suppression window (s)', 'suppression'],
                  ] as const
                ).map(([name, key]) => (
                  <Field name={name} key={key}>
                    <input
                      required
                      className={field}
                      type="number"
                      min={1}
                      value={editing[key]}
                      onChange={(e) => edit({ [key]: e.target.value })}
                    />
                  </Field>
                ))}
              </div>
              <Field name="LLM model">
                <input
                  className={field}
                  value={editing.model}
                  onChange={(e) => edit({ model: e.target.value })}
                />
              </Field>
              <Field name="Canary URL">
                <input
                  className={field}
                  type="url"
                  value={editing.canaryUrl}
                  onChange={(e) => edit({ canaryUrl: e.target.value })}
                />
              </Field>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={editing.stepThrough}
                  onChange={(e) => edit({ stepThrough: e.target.checked })}
                />
                Default to step-through
              </label>
            </>
          ) : (
            <>
              <Field name="Workspace name">
                <input
                  required
                  className={field}
                  value={editing.name}
                  onChange={(e) => edit({ name: e.target.value })}
                />
              </Field>
              <Field name="Timezone">
                <input
                  required
                  className={field}
                  value={editing.timezone}
                  onChange={(e) => edit({ timezone: e.target.value })}
                />
              </Field>
              <PreviewNote>
                Data retention and workspace deletion are not connected to a
                server.
              </PreviewNote>
            </>
          )}
          <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-line bg-surface pt-3">
            <button
              type="button"
              className={btn}
              onClick={() => setEditing(draft)}
              disabled={!dirty}
            >
              Discard
            </button>
            <button className={light} disabled={!dirty}>
              Save changes
            </button>
          </div>
        </form>
        {!agent && (
          <button
            className={`${danger} mt-4`}
            onClick={() => {
              setTyped('')
              setConfirm(true)
            }}
          >
            Reset workspace preview
          </button>
        )}
        {confirm && (
          <Modal
            title={
              agent
                ? 'Confirm higher autonomy preference'
                : `Reset ${draft.name}?`
            }
            onClose={() => setConfirm(false)}
          >
            <p className="text-sm text-muted">
              {agent
                ? 'This updates the local draft only. It will not change the running agent.'
                : 'This resets the local setup draft, not server data.'}
            </p>
            {!agent && (
              <div className="mt-3">
                <Field name={`Type ${draft.name} to confirm`}>
                  <input
                    className={field}
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                  />
                </Field>
              </div>
            )}
            <button
              disabled={!agent && typed !== draft.name}
              className={`${danger} mt-4`}
              onClick={() => {
                if (agent) save()
                else {
                  update(initial)
                  setEditing(initial)
                  setConfirm(false)
                  record('Workspace setup draft reset')
                  flash('Workspace setup draft reset.')
                }
              }}
            >
              Confirm
            </button>
          </Modal>
        )}
      </>
    )
  }
  if (path === '/app/audit')
    return (
      <>
        <Heading
          kicker="Workspace / Audit"
          title="Audit log"
          text="Actions taken in this preview session. This is not a production audit trail."
        />
        <input
          className={`${field} mb-4 max-w-md`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter events…"
          aria-label="Filter audit events"
        />
        <Table
          cols={['Actor', 'Action', 'Time', 'Source']}
          rows={auditLog
            .filter((x) => x.what.toLowerCase().includes(query.toLowerCase()))
            .map((x) => [
              'Preview operator',
              x.what,
              new Date(x.at).toLocaleString(),
              'This browser',
            ])}
        />
      </>
    )
  if (path === '/app/notifications')
    return (
      <>
        <Heading
          kicker="Workspace / Notifications"
          title="Notifications"
          text="Review channel and event preferences before connecting delivery providers."
        />
        <Table
          cols={['Channel', 'Status', 'Test delivery']}
          rows={['Slack', 'Email', 'Webhook'].map((x) => [
            x,
            <Status value="Not configured" />,
            <span className="text-muted">Requires delivery API</span>,
          ])}
        />
        <div className={`${panel} mt-4 grid gap-1 p-4`}>
          <h2 className="text-lg">Event preferences</h2>
          {['Incident opened', 'Approval needed', 'Escalated', 'Recovered'].map(
            (x) => (
              <label
                className="flex min-h-11 items-center gap-2 text-sm"
                key={x}
              >
                <input
                  type="checkbox"
                  checked={notify.includes(x)}
                  onChange={(e) =>
                    setNotify((n) =>
                      e.target.checked ? [...n, x] : n.filter((v) => v !== x),
                    )
                  }
                />
                {x}
              </label>
            ),
          )}
          <Field name="Quiet hours start (example)">
            <input className={field} type="time" />
          </Field>
          <p className="mt-2 text-sm text-muted">
            Selections are illustrative. No messages will be sent.
          </p>
        </div>
      </>
    )
  if (path === '/app/team')
    return (
      <>
        <Heading
          kicker="Workspace / Team"
          title="Members & roles"
          text="Review what each role is intended to do. Invitations and permission enforcement are not available."
        />
        <Table
          cols={['Role', 'Intended permissions']}
          rows={[
            ['Owner', 'Manage workspace, billing, and access.'],
            ['Admin', 'Manage configuration and sandbox access.'],
            ['Operator', 'Review incidents and approve actions.'],
            ['Viewer', 'Read-only access to incidents and reports.'],
          ]}
        />
        <div className="mt-4">
          <PreviewNote>
            No team members or pending invitations are stored in this preview.
          </PreviewNote>
        </div>
      </>
    )
  if (path === '/app/api-keys')
    return (
      <>
        <Heading
          kicker="Workspace / API keys"
          title="API keys"
          text="Scoped keys will require server-side creation and revocation."
        />
        <Table cols={['Name', 'Scope', 'Expires', 'Last used']} rows={[]} />
        <div className="mt-4">
          <PreviewNote>
            Key creation is disabled. Never paste a real key into this preview.
          </PreviewNote>
        </div>
      </>
    )
  return (
    <>
      <Heading
        kicker="Workspace / Billing"
        title="Billing & usage"
        text="Plans, invoice history, and payment methods will be available through a hosted billing integration."
      />
      <div className={`${panel} p-5`}>
        <Eyebrow>Current access</Eyebrow>
        <h2 className="mt-2 text-xl">Unbilled preview</h2>
        <p className="mt-2 text-sm text-muted">
          There is no payment method on file, and usage is not metered.
        </p>
      </div>
    </>
  )
}

const pathNow = () =>
  location.pathname === '/' && location.hash === '#chaos'
    ? '/app/chaos'
    : location.pathname === '/' && location.hash === '#control'
      ? '/app'
      : location.pathname.replace(/\/$/, '') || '/'
const authPaths = [
  '/signin',
  '/signup',
  '/forgot',
  '/reset',
  '/verify-email',
  '/sso',
]
function readDraft(): Draft {
  try {
    return {
      ...initial,
      ...JSON.parse(sessionStorage.getItem('faultline-setup-v2') || '{}'),
    }
  } catch {
    return initial
  }
}
export function FaultlineProduct() {
  const [path, setPath] = useState(pathNow)
  const [draft, setDraft] = useState(readDraft)
  const [snapshot, setSnapshot] = useState<CoreSnapshot>({
    state: demo,
    events: seedEvents,
    connected: false,
    live: false,
  })
  const [urls, setUrls] = useState(endpoints)
  const [checks, setChecks] = useState<Check[][]>(() =>
    serviceNames.map(() => []),
  )
  const [testing, setTesting] = useState<number[]>([])
  const [auditLog, setAudit] = useState<Audit[]>([])
  const [toast, setToast] = useState('')
  const [compact, setCompact] = useState(false)
  const [overlay, setOverlay] = useState<
    'search' | 'health' | 'user' | 'notifications' | 'workspace'
  >()
  const [search, setSearch] = useState('')
  const app = path === '/app' || path.startsWith('/app/')
  const coreActive = path === '/app' || path === '/app/chaos'
  const setup = path.startsWith('/onboarding')
  const auth = authPaths.includes(path)
  const go = useCallback<Nav>((p) => {
    if (externalPaths.has(p)) {
      window.location.assign(p)
      return
    }
    if (pathNow() !== p || location.hash) history.pushState({}, '', p)
    setPath(p)
    setOverlay(undefined)
    window.scrollTo(0, 0)
  }, [])
  const record = useCallback(
    (what: string) =>
      setAudit((x) => [{ what, at: Date.now() }, ...x].slice(0, 200)),
    [],
  )
  const update = (p: Partial<Draft>) => setDraft((x) => ({ ...x, ...p }))
  function core(action: string) {
    go('/app')
    setTimeout(
      () =>
        window.dispatchEvent(
          new CustomEvent('faultline-core', { detail: action }),
        ),
      50,
    )
  }
  useEffect(() => {
    const pop = () => {
      setPath(pathNow())
      setOverlay(undefined)
    }
    addEventListener('popstate', pop)
    addEventListener('hashchange', pop)
    return () => {
      removeEventListener('popstate', pop)
      removeEventListener('hashchange', pop)
    }
  }, [])
  useEffect(() => {
    try {
      sessionStorage.setItem('faultline-setup-v2', JSON.stringify(draft))
    } catch {
      /* optional persistence */
    }
  }, [draft])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 4500)
    return () => clearTimeout(t)
  }, [toast])
  useEffect(() => {
    if (!app) return
    const key = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        setSearch('')
        setOverlay('search')
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [app])
  const pushCheck = (id: number, result: Check) =>
    setChecks((old) =>
      old.map((x, i) => (i === id ? [...x, result].slice(-20) : x)),
    )
  async function test(id: number) {
    const at = Date.now()
    setTesting((x) => [...x, id])
    try {
      const url = new URL(urls[id], location.origin)
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        throw new Error(
          'Enter a valid HTTP(S) service URL without credentials, query parameters, or a fragment.',
        )
      const suffix = ['/state', '/faults', '/health', '/health'][id]
      const response = await fetch(`${url.href.replace(/\/+$/, '')}${suffix}`, {
        signal: AbortSignal.timeout(5000),
      })
      if (!response.ok)
        throw new Error(
          `The service returned HTTP ${response.status}. Check the URL and verify the service is running.`,
        )
      const payload = await response.json().catch(() => undefined)
      if (
        (id === 0 &&
          (!payload ||
            typeof payload.mode !== 'string' ||
            typeof payload.llm !== 'string')) ||
        (id === 1 && !Array.isArray(payload) && !Array.isArray(payload?.faults))
      )
        throw new Error(
          'Wrong service: the response did not match the expected API.',
        )
      pushCheck(id, {
        at,
        ms: Date.now() - at,
        status: id === 0 && payload.llm_ok === false ? 'Degraded' : 'Connected',
        payload,
        detail:
          id === 0
            ? `${payload.mode} · ${payload.llm} · LLM ${payload.llm_ok ? 'available' : 'unavailable'}${payload.code_hash ? ` · ${payload.code_hash}` : ''}${payload.llm_error ? ` · ${payload.llm_error}` : ''}`
            : `${suffix} responded successfully.`,
      })
    } catch (error) {
      const detail =
        error instanceof Error && error.name === 'TimeoutError'
          ? 'The request timed out. Check the address and whether the service is running.'
          : error instanceof TypeError
            ? 'The browser couldn’t reach the service. Check the URL, then add CORSMiddleware allowing this preview origin or configure a same-origin proxy.'
            : error instanceof Error
              ? error.message
              : 'The check failed.'
      pushCheck(id, { at, status: 'Disconnected', detail })
    } finally {
      setTesting((x) => x.filter((i) => i !== id))
    }
  }

  const net: Connectivity = {
    urls,
    setUrl: (id, value) => {
      setUrls((x) => x.map((v, i) => (i === id ? value : v)))
      setChecks((x) => x.map((v, i) => (i === id ? [] : v)))
    },
    checks,
    testing,
    test,
    disable: (id) => {
      setUrls((x) => x.map((v, i) => (i === id ? '' : v)))
      pushCheck(id, {
        at: Date.now(),
        status: 'Not configured',
        detail: 'Disabled in this preview tab.',
      })
      record(`${serviceNames[id]} connection disabled`)
    },
  }
  const health: Check['status'] = snapshot.live
    ? snapshot.connected
      ? snapshot.state.llm_ok
        ? 'Connected'
        : 'Degraded'
      : 'Disconnected'
    : 'Not configured'
  const title =
    routes.find(
      ([, url]) =>
        path === url || (url !== '/app' && path.startsWith(`${url}/`)),
    )?.[0] || 'Workspace'
  useEffect(() => {
    document.title = `${app ? title + ' · ' : ''}Faultline`
  }, [app, title])
  if (!app)
    return setup ? (
      <Onboard path={path} go={go} draft={draft} update={update} net={net} />
    ) : auth ? (
      <Auth key={path} path={path} go={go} />
    ) : (
      <Marketing path={path} go={go} />
    )
  return (
    <div
      className={`mx-auto grid min-h-screen max-w-[1800px] grid-cols-[minmax(0,1fr)] ${compact ? 'md:grid-cols-[64px_minmax(0,1fr)]' : 'md:grid-cols-[64px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)]'}`}
    >
      <aside className="hidden border-r border-line bg-[#0d0d0d] md:block">
        <div className="sticky top-0 flex max-h-screen min-h-screen flex-col overflow-y-auto p-2">
          <div className="mb-4 flex justify-center border-b border-line pb-2">
            <button
              aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => setCompact(!compact)}
              className={`${ghost} !px-2 text-signal`}
            >
              <Icon name="mark" size={22} />
              <span
                className={
                  compact
                    ? 'hidden'
                    : 'hidden text-lg font-semibold text-white xl:inline'
                }
              >
                Faultline.
              </span>
            </button>
          </div>
          <nav className="grid gap-1" aria-label="Workspace">
            {routes.map(([name, url, icon], i) => (
              <Link
                key={url}
                to={url}
                go={go}
                className={`flex min-h-11 items-center justify-center gap-2 rounded-md px-2 text-sm ${title === name ? 'bg-raised text-white' : 'text-muted hover:bg-raised hover:text-white'} ${!compact ? 'xl:justify-start xl:px-3' : ''} ${i === 7 || i === 8 ? 'mt-2 border-t border-line' : ''}`}
              >
                <span title={name} className={i === 7 ? 'text-signal' : ''}>
                  <Icon name={icon} size={17} />
                </span>
                <span
                  className={compact ? 'sr-only' : 'sr-only xl:not-sr-only'}
                >
                  {name}
                  {i === 7 && (
                    <small className="block text-xs text-signal">
                      Attacker side
                    </small>
                  )}
                </span>
              </Link>
            ))}
          </nav>
          <button
            className={`${ghost} mt-auto !px-1`}
            onClick={() => setOverlay('user')}
            aria-label="User menu"
          >
            <span className="grid size-7 shrink-0 place-items-center rounded-full border border-strong bg-raised font-mono text-xs text-white">
              OP
            </span>
            <span className={compact ? 'hidden' : 'hidden xl:inline'}>
              Preview operator
            </span>
          </button>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-10 flex min-h-14 flex-wrap items-center justify-between gap-x-2 border-b border-line bg-base/95 px-2 backdrop-blur sm:px-4">
          <div className="flex min-w-0 items-center gap-1">
            <button
              className={`${ghost} md:hidden`}
              onClick={() => {
                setSearch('')
                setOverlay('search')
              }}
              aria-label="Workspace navigation"
            >
              <Icon name="queue" />
            </button>
            <button
              className={`${ghost} min-w-0 !px-1`}
              onClick={() => setOverlay('workspace')}
            >
              <Icon name="box" />
              <span className="max-w-[120px] truncate sm:max-w-[250px]">
                {draft.name}
              </span>
              <Icon name="down" size={13} />
            </button>
          </div>
          <div className="flex items-center gap-1">
            <button
              className={`${ghost} !px-2`}
              onClick={() => {
                setSearch('')
                setOverlay('search')
              }}
              aria-label="Open command palette"
            >
              <Icon name="radar" />
              <span className="hidden sm:inline">Search</span>
              <kbd className="hidden rounded border border-line px-1 font-mono text-xs text-muted lg:inline">
                ⌘ K
              </kbd>
            </button>
            <button
              className={`${ghost} !px-1`}
              onClick={() => setOverlay('health')}
              aria-label="Open connectivity status"
            >
              {snapshot.live ? (
                <Status value={health} />
              ) : (
                <span className="rounded-full border border-line px-2 py-1 font-mono text-xs text-warn">
                  DEMO
                </span>
              )}
            </button>
            <button
              className={`${ghost} !px-2`}
              onClick={() => setOverlay('notifications')}
              aria-label="Notifications"
            >
              <Icon name="bolt" />
            </button>
            <button
              className={`${ghost} !px-2`}
              aria-label="User menu"
              onClick={() => setOverlay('user')}
            >
              <span className="grid size-7 place-items-center rounded-full border border-strong bg-raised font-mono text-xs">
                OP
              </span>
            </button>
          </div>
        </header>
        <ControlRoom
          page={path === '/app/chaos' ? 'chaos' : 'control'}
          active={coreActive}
          onSnapshot={setSnapshot}
          audit={record}
        />
        {!coreActive && (
          <main className="mx-auto max-w-[1280px] p-4 sm:p-7 lg:p-9">
            {path === '/app/connections' ? (
              <Connections net={net} snapshot={snapshot} core={core} />
            ) : path.startsWith('/app/incidents') ? (
              <Incidents
                key={path}
                snapshot={snapshot}
                path={path}
                go={go}
                flash={setToast}
              />
            ) : (
              <Management
                key={path}
                path={path}
                draft={draft}
                update={update}
                snapshot={snapshot}
                auditLog={auditLog}
                record={record}
                flash={setToast}
              />
            )}
          </main>
        )}
        {path === '/app' && !draft.complete && (
          <div className="p-4 sm:p-5">
            <details className={`${panel} px-4`}>
              <summary className="flex min-h-11 items-center text-sm">
                Workspace setup checklist
              </summary>
              <ul className="space-y-2 pb-3 text-sm text-muted">
                {[
                  'Connected agent',
                  'Connected shop',
                  'LLM healthy',
                  'First canary pass',
                  'Notifications',
                  'Invited a teammate',
                ].map((x, i) => (
                  <li key={x}>
                    {[
                      !!checks[0].at(-1)?.payload,
                      checks[2].at(-1)?.status === 'Connected',
                      checks[0].at(-1)?.payload?.llm_ok === true,
                      snapshot.live && snapshot.state.journey.status === 'ok',
                      false,
                      false,
                    ][i]
                      ? '✓ '
                      : '○ '}
                    {x}
                  </li>
                ))}
              </ul>
              <Link
                to={`/onboarding/${draft.progress}`}
                go={go}
                className={`${btn} mb-4`}
              >
                Resume setup
              </Link>
            </details>
          </div>
        )}
      </div>
      {overlay === 'search' && (
        <Modal title="Command palette" onClose={() => setOverlay(undefined)}>
          <input
            autoFocus
            className={field}
            placeholder="Search pages, incidents, or actions…"
            aria-label="Search commands"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="mt-2 grid max-h-[55vh] overflow-auto">
            {[
              ...routes.map(([x, url]) => ({ name: x, run: () => go(url) })),
              ...snapshot.state.incidents.map((x) => ({
                name: `Open ${x.id}`,
                run: () => go(`/app/incidents/${x.id}`),
              })),
              { name: 'Connect APIs', run: () => core('connect') },
              ...(matchMedia('(min-width: 768px)').matches
                ? [
                    { name: 'Reset Control Room', run: () => core('reset') },
                    { name: 'Switch mode', run: () => go('/app/agent') },
                  ]
                : []),
            ]
              .filter((x) =>
                x.name.toLowerCase().includes(search.toLowerCase()),
              )
              .map((x) => (
                <button
                  className={`${ghost} !justify-start`}
                  key={x.name}
                  onClick={x.run}
                >
                  {x.name}
                  <Icon name="chevron" size={13} />
                </button>
              ))}
          </div>
        </Modal>
      )}
      {overlay === 'health' && (
        <Modal title="Connectivity" onClose={() => setOverlay(undefined)}>
          <Status value={health} />
          <p className="mt-3 text-sm text-muted">
            {!snapshot.live
              ? 'The workspace is using local demo data.'
              : snapshot.connected
                ? 'The Agent API is responding.'
                : 'The Agent API is unreachable. The Control Room shows the last known state.'}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to="/app/connections" go={go} className={btn}>
              View all connections
            </Link>
            <button className={btn} onClick={() => core('connect')}>
              API settings
            </button>
          </div>
        </Modal>
      )}
      {overlay === 'workspace' && (
        <Modal title="Workspace" onClose={() => setOverlay(undefined)}>
          <p className="text-sm text-muted">
            {draft.name} is the only workspace in this preview.
          </p>
          <Link
            to={`/onboarding/${draft.progress}`}
            go={go}
            className={`${btn} mt-4`}
          >
            Open setup
          </Link>
        </Modal>
      )}
      {overlay === 'user' && (
        <Modal title="Preview operator" onClose={() => setOverlay(undefined)}>
          <p className="text-sm text-muted">
            No account is signed in. This workspace does not enforce production
            roles.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to="/app/team" go={go} className={btn}>
              View roles
            </Link>
            <Link to="/" go={go} className={btn}>
              Back to site
            </Link>
          </div>
        </Modal>
      )}
      {overlay === 'notifications' && (
        <Modal title="Notifications" onClose={() => setOverlay(undefined)}>
          <p className="text-sm text-muted">
            {snapshot.state.approvals.length
              ? `${snapshot.state.approvals.length} action awaiting operator review.`
              : 'No pending approval notifications.'}
          </p>
          <Link
            to={snapshot.state.approvals.length ? '/app' : '/app/notifications'}
            go={go}
            className={`${btn} mt-3`}
          >
            {snapshot.state.approvals.length
              ? 'Open Control Room'
              : 'View preferences'}
          </Link>
        </Modal>
      )}
      {toast && (
        <div
          role="status"
          className="fixed right-4 bottom-4 z-30 flex max-w-[90vw] items-center gap-2 rounded-lg border border-strong bg-raised px-3 text-sm"
        >
          <Icon name="check" />
          {toast}
          <button
            className={ghost}
            aria-label="Dismiss toast"
            onClick={() => setToast('')}
          >
            <Icon name="x" />
          </button>
        </div>
      )}
    </div>
  )
}

export default FaultlineProduct
