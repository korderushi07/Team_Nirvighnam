# PROJECT_CONTEXT.md: Self-Healing Starter Kit (TicketNest + Healer Agent)

> **Purpose.** This document lets a developer or AI assistant understand this repository without re-reading the whole codebase.
> It was produced by reading the source on **2026-12-20** (HEAD `4e581bc "version updated"`, with local changes only in
> `config/deploys.jsonl` and `config/worker.json`, which are runtime data). Application code was not modified.
>
> **Secrets policy.** Only environment variable *names* appear here. Default credentials hardcoded in `docker-compose.yml` and
> `db/init.sql` are mentioned as a risk, but their values are deliberately omitted.

### Status legend (used throughout)

| Label | Meaning |
|---|---|
| **✅ Working (verified)** | Observed working at runtime during this audit: live Docker stack, browser run, or passing test. |
| **🟢 Implemented + unit-tested** | Code exists and offline tests in `tests/` exercise it (tests pass). Not necessarily observed live. |
| **🟡 Implemented, untested** | Code exists and reads correctly, but was not exercised during this audit. |
| **🟠 Partial** | Works for some cases only, or has known gaps. |
| **🧪 Mock / hardcoded** | Placeholder data, simulated behaviour or a dummy implementation. |
| **📋 Planned** | Mentioned in docs/TODOs, with no implementation. |
| **❌ Broken / deprecated** | Known not to work as intended, or unused legacy code. |

**What was actually verified during this audit:**
- The full Docker stack was running locally: `GET :8100/state` responded, and the containers were listed via `docker ps`.
- All 26 offline unit tests passed (Python 3.14.7, pytest 9.1.1).
- The new React flow was driven end to end in headless Chrome against the live agent.
- A live incident (INC-005) was observed ending `escalated / forbidden_fix`.
- `tests/e2e_local.py` was **not** run, because it needs Linux Postgres/Redis binaries.

---

## 1. Executive Summary

| Item | Description |
|---|---|
| **Product name** | "Self-Healing Starter Kit (INFRA-01)" (`readme.md`). The demo app under test is **TicketNest**. The new UI is branded **Nirvighnam** (team name: Team Nirvighnam). An alternative React UI in the repo is branded **Faultline**. |
| **Vision** | An AI on-call agent that detects real customer-facing failures, fixes the safe ones by itself inside hard guardrails, proves the fix with an independent check, and hands everything else to a human with a complete report. |
| **Problem** | Classic health checks lie: containers can be "running" while customers cannot complete a purchase (silent failures). On-call humans are slow, and unconstrained LLM agents with shell access are dangerous and claim success without proof. |
| **Solution** | A **canary "robot buyer"** tests the real journey every 3 s. Failures open an incident for a **Gemini-driven agent** that has **only whitelisted tools**. Every state change passes a **policy gate written in Python** (rules R0–R8). **Recovery is decided by a deterministic verifier**, never by the LLM. Faults are injected from a separate **Chaos** service. |
| **Target users** | SRE / on-call engineers and platform teams; in the current form, hackathon judges and demo audiences. |
| **Core value proposition** | "Safe autonomy": the AI reasons, but code decides what is allowed (policy) and what counts as fixed (verifier). Every step is visible and auditable in a timeline and a Markdown incident report. |
| **Development stage** | **Hackathon prototype / demo.** Runs on one laptop via `docker compose`. Single target app, no persistence of incidents, no real auth, no CI. The backend core is fairly mature (audited, with unit tests). The frontend is new and partly client-side only. |

---

## 2. Product Features

| # | Feature | Description | User benefit | Status | Related files | Dependencies |
|---|---|---|---|---|---|---|
| F1 | Canary robot buyer | Books a ticket (`POST /checkout`) every `CANARY_INTERVAL_S` (3 s) and waits up to 8 s for `ticket_status=issued` | Detects failures customers actually feel | ✅ Working (verified) | `agent/monitor.py` (`Canary`, `Monitor`) | shop, worker, provider, DB, Redis |
| F2 | Symptom watcher (2nd trigger) | Read-only poll: orders pending > 15 s, or a growing dead-letter queue | Catches failures the canary misses | 🟡 Implemented, untested (seen producing triggers like "1 order(s) pending…" in live incidents) | `agent/monitor.py` (`SymptomWatcher`), `agent/loop.py:_supervise` | Postgres (read-only role), Redis |
| F3 | Incident lifecycle | Opens `INC-NNN`, runs up to 3 attempts, closes as recovered / partial / escalated | Structured response instead of ad-hoc reactions | ✅ Working (verified live) | `agent/loop.py` (`Healer`) | LLM, tools, policy, verifier |
| F4 | LLM agent (Gemini) | Tool-calling loop through Gemini's OpenAI-compatible endpoint | Diagnoses unknown failures from evidence | ✅ Working (live LLM check OK, model `gemini-3.5-flash-lite` configured locally) | `agent/llm.py`, `agent/prompts.py` | `openai` SDK, `GEMINI_API_KEY` |
| F5 | Whitelisted tools | 6 read, 4 safe, 1 approval, 1 forbidden and 4 meta tools | The agent can only do what is listed | 🟢 Implemented + unit-tested | `agent/tools.py` | Docker socket, Redis, Postgres RO |
| F6 | Policy gate R0–R8 | Every state-changing call is evaluated by code; the first failing rule blocks | Hard safety guarantees independent of the prompt | 🟢 Implemented + unit-tested | `agent/policy.py` | `tools.py`, `deploys.py` |
| F7 | Autonomy modes | `shadow` / `approval` / `autonomous`, persisted to `state/mode.json` | Operator controls the blast radius | ✅ Working (verified via UI → `POST /mode`) | `agent/loop.py:set_mode`, `agent/policy.py` (R8) | — |
| F8 | Human approvals | Pending approval with a 180 s timeout (auto-deny) | Human-in-the-loop for risky actions | 🟡 Implemented, untested live in this audit | `agent/loop.py:_await_approval`, `decide_approval` | API + UI |
| F9 | Step-through mode | Pauses before every tool call; auto-continues after 60 s | Explainability / teaching demo | 🟡 Implemented, untested | `agent/loop.py:_step_through`, `continue_step` | API + UI |
| F10 | Independent verifier | Canary over a 20 s window, queue drained, no duplicates, no stuck orders | "Recovered" cannot be faked by the LLM | 🟢 Implemented + unit-tested | `agent/verify.py` | Canary, Redis, Postgres RO |
| F11 | Multi-attempt healing | Diagnose → policy → act → verify, up to `HEAL_MAX_ATTEMPTS` (3); the retry gets the verifier output and the actions already tried | Learns from a failed fix within one incident | 🟢 Implemented + unit-tested (`tests/test_attempts.py`) | `agent/loop.py:_run`, `_attempt`, `_retry_message` | — |
| F12 | Operator handoff | Hypothesis, evidence, attempts, still-broken, suggested steps, proposed replays | Clean escalation to a human | ✅ Working (verified in UI for INC-003/INC-005) | `agent/loop.py:_handoff` | — |
| F13 | Dead-job replay proposals | After partial/recovered, proposes `replay_dead_job` for stranded orders; the operator approves after the incident | Lets humans finish recovery safely (no duplicates, R6) | 🟡 Implemented, untested click path | `agent/loop.py:decide_replay`, `agent/tools.py:replay_dead_job` | — |
| F14 | Incident report (Markdown) | Root cause, actions, attempts, verification, snapshot, timeline | Post-mortem ready, downloadable | ✅ Working (verified rendering in UI) | `agent/incident.py:build_brief` | `DISPLAY_TZ` |
| F15 | Event timeline | Append-only events (thought/tool/result/policy/approval/verify/step/report/system) | Full audit trail, live reasoning | 🟠 Partial: in memory plus an append to `state/events.jsonl`, **never reloaded** | `agent/events.py` | — |
| F16 | Versioned worker config + rollback | `config/worker.json` + `history/worker.vN.json` + `deploys.jsonl` | Realistic "bad deploy → rollback" | 🟢 Implemented + unit-tested (R5) | `agent/deploys.py`, `chaos/deploys.py` (identical copy) | `./config` bind mount |
| F17 | Chaos injection (4 faults + random + reset) | Breaks the system from outside the app | Realistic, non-scripted failures | ✅ Working (verified live; the API was exercised by the user) | `chaos/faults.py`, `chaos/app.py` | Docker socket, admin DB URL |
| F18 | Chaos Console UI | Standalone HTML page on :8200 | Adversary tool separate from the control room | 🟡 Implemented, untested here | `chaos/app.py` (`CONSOLE_HTML`) | — |
| F19 | Mock LLM | Rule-based, **fault-scripted** test double | Offline testing without an API key | 🧪 Mock (by design, offline only) | `agent/mock_llm.py` | `LLM_PROVIDER=mock` |
| F20 | New SaaS-style UI (Nirvighnam) | Landing → login → projects → new project → setup → project dashboard | Clean operator UX | ✅ Working (verified in browser) | `dashboard/frontend/src/flow/*` | Agent API via proxy |
| F21 | Dummy auth | Any email/password; the session is kept in `localStorage` | Demo onboarding | 🧪 Mock | `dashboard/frontend/src/auth/*` | — |
| F22 | Projects | Create/rename/remove projects, kept in `localStorage`; **all projects bind to the single agent** | Supabase/Vercel-like flow | 🧪 Mock (client-side only) | `dashboard/frontend/src/flow/store.ts` | — (no backend endpoints, see `BACKEND_TODO.md`) |
| F23 | Setup wizard live checks | Agent API / AI model / services / customer journey checks from `/state` | Honest connection validation | ✅ Working (verified) | `dashboard/frontend/src/flow/Setup.tsx` | `/state` |
| F24 | Legacy React app shell + "Faultline" UI | Sidebar app with 15+ pages, many placeholders; Faultline starts on **demo data** and can "connect" to real URLs | Earlier design iteration | 🟠 Partial / 🧪 Mock (routable but unlinked) | `dashboard/frontend/src/pages/*`, `components/AppShell.tsx`, `faultline/*` | — |
| F25 | Legacy Streamlit dashboard | Original Control Room | — | ❌ Deprecated (no longer started by the Dockerfile) | `dashboard/app.py` | streamlit |
| F26 | Standalone HTML dashboard | Single-file dashboard served by `server.py` | — | ❌ Removed (superseded by the React build) | (was `dashboard/static/index.html`) | — |
| F27 | Baseline comparison, 2nd target app, Z3 policy solver, Slack/email notifications | Listed as future work | — | 📋 Planned | `readme.md` §10, `BACKEND_TODO.md` | — |

---

## 3. Complete Technology Stack

Python dependency versions are **unpinned** in every `requirements.txt`. The versions below were read from inside the running
`tn-agent` container (`pip list`) and from `dashboard/frontend/node_modules`. Other containers may resolve different versions at
build time.

| Layer | Technology | Version (discovered) | Where |
|---|---|---|---|
| Frontend | React | 19.3.1 | `dashboard/frontend/package.json` |
| | React Router DOM | 7.18.8 | 〃 |
| | TanStack React Query | 5.108.9 | 〃 (polling every 1.5–2 s) |
| | Vite | 8.4.4 (`^8.4.3`) | 〃 |
| | TypeScript | 5.9.3 | 〃 |
| | Tailwind CSS (+ `@tailwindcss/vite`) | 4.3.5 | Used by legacy pages; the new flow uses plain scoped CSS (`flow/flow.css`) |
| | ESLint 10, oxlint, Prettier 3 | see package.json | lint/format scripts |
| | Node (build image) | `node:22-alpine` | `dashboard/Dockerfile` |
| Dashboard server | FastAPI + uvicorn + httpx (reverse proxy) | unpinned | `dashboard/server.py` |
| Legacy UI | Streamlit ≥ 1.40 | unpinned | `dashboard/app.py` (unused at runtime) |
| Backend services | Python | 3.12-slim images (local tests ran on 3.14.7) | all `*/Dockerfile` |
| | FastAPI / uvicorn / pydantic | 0.168.3 / 0.58.0 / 2.14.4 (agent container) | agent, shop, provider, chaos |
| | requests | 2.34.2 | agent, worker, chaos |
| Database | PostgreSQL | `postgres:16-alpine` | `docker-compose.yml` |
| | psycopg2-binary | unpinned | agent, shop, worker, chaos |
| Queue | Redis | `redis:7-alpine`; client `redis` 8.2.1 | lists `jobs`, `jobs:dead` |
| AI / LLM | Google **Gemini** via the OpenAI-compatible endpoint `https://generativelanguage.googleapis.com/v1beta/openai/` | `openai` SDK 3.74.1; default model `gemini-2.5-flash` (`settings.py`) | `agent/llm.py` |
| Agent framework | **None.** A custom hand-written tool-calling loop (no LangChain, CrewAI, etc.) | — | `agent/loop.py` |
| Infra control | Docker SDK for Python (`docker` 7.2.0) over the mounted `/var/run/docker.sock` | — | `agent/infra.py`, `chaos/infra.py` |
| Infrastructure | Docker Compose (project name `ticketnest`), 8 services | — | `docker-compose.yml` |
| Deployment | Local laptop only (Docker Desktop / WSL2 on Windows) | — | `readme.md` |
| Monitoring | Built-in: canary, event log, dashboard. No Prometheus/Grafana/OTel. | — | — |
| Third-party integrations | Google AI Studio (Gemini API), Google Fonts (CSS `@import`) | — | — |
| Tests | Python `unittest` (runnable with pytest) | pytest 9.1.1 used in this audit | `tests/` |

---

## 4. System Architecture

### 4.1 High-level

```mermaid
flowchart LR
    subgraph User["Operator / Judge (browser)"]
        UI["React SPA<br/>(Nirvighnam flow)"]
        CC["Chaos Console<br/>:8200 HTML"]
        SHOPUI["TicketNest site<br/>:8000"]
    end

    subgraph Dash["tn-dashboard :8501"]
        SRV["server.py<br/>FastAPI static + proxy"]
    end

    subgraph AgentC["tn-agent :8100"]
        API["api.py<br/>control API"]
        HEAL["loop.py Healer<br/>(supervisor + incident threads)"]
        MON["monitor.py<br/>Canary + Monitor + SymptomWatcher"]
        POL["policy.py<br/>R0–R8 gate"]
        VER["verify.py<br/>verifier"]
        TOOLS["tools.py<br/>Toolbox"]
        LLM["llm.py<br/>GeminiLLM / MockLLM"]
    end

    subgraph App["Test service: TicketNest"]
        SHOP["tn-shop :8000<br/>FastAPI"]
        WORK["tn-worker<br/>queue consumer"]
        PROV["tn-provider :9000 (internal)<br/>mock ticket issuer"]
        DB[("tn-db Postgres 16")]
        RD[("tn-redis<br/>jobs, jobs:dead")]
    end

    CHAOS["tn-chaos :8200<br/>faults.py"]
    GEM[["Google Gemini API"]]
    DOCK[["Docker daemon<br/>/var/run/docker.sock"]]
    CFG[/"./config<br/>worker.json + history"/]
    ST[/"./state<br/>events.jsonl, mode.json"/]

    UI -->|"/api/agent/*, /api/chaos/*"| SRV
    SRV -->|HTTP proxy| API
    SRV -->|HTTP proxy| CHAOS
    CC --> CHAOS
    SHOPUI --> SHOP

    API --> HEAL
    HEAL --> MON & POL & VER & TOOLS & LLM
    LLM -->|HTTPS| GEM
    MON -->|"POST /checkout, GET /orders"| SHOP
    TOOLS -->|"RO SQL as agent_ro"| DB
    TOOLS --> RD
    TOOLS -->|"logs/restart/pause/unpause"| DOCK
    TOOLS --> CFG
    HEAL --> ST

    SHOP -->|INSERT orders| DB
    SHOP -->|LPUSH jobs| RD
    WORK -->|LINDEX/LREM jobs| RD
    WORK -->|"POST /issue"| PROV
    WORK -->|"INSERT tickets, UPDATE orders"| DB
    WORK -.reads at start.-> CFG

    CHAOS -->|"pause provider / restart worker"| DOCK
    CHAOS -->|"poison checkout"| SHOP
    CHAOS -->|"ALTER DATABASE (admin)"| DB
    CHAOS -->|"write bad config version"| CFG
    CHAOS -->|"reset: DEL queues"| RD
```

### 4.2 Communication paths

| From → To | Mechanism | Details |
|---|---|---|
| Browser → dashboard | HTTP, same origin | React Query polls `/api/agent/state` (2 s), `/events?after=N` (1.5 s), `/incidents` (2 s), `/incidents/{id}` (2 s). `dashboard/frontend/src/hooks/useAgent.ts` |
| Dashboard → agent/chaos | Reverse proxy | `server.py: proxy()` forwards `/api/{agent\|chaos}/{path}` with httpx (60 s timeout, 4 s connect); returns 502 when unreachable. In dev, Vite proxies the same prefixes (`vite.config.ts`). |
| Agent → shop | HTTP | Canary `POST /checkout` and `GET /orders/{id}`; `http_probe` hits `/health`. |
| Agent → DB | psycopg2, role `agent_ro`, `readonly=True` session, `statement_timeout=3000` | `Toolbox._rows()`; max 30 rows via `fetchmany`. |
| Agent → Redis | redis-py | `LLEN`, `LINDEX`, `LRANGE`, `LREM`, `LPUSH` on `jobs` / `jobs:dead`. |
| Agent → Docker | Docker SDK over the socket | Only the containers in `settings.CONTAINERS` (`tn-shop`, `tn-worker`, `tn-provider`). |
| Agent → Gemini | HTTPS, OpenAI-compatible chat completions with `tools` | Min 4 s spacing between calls; retries 429/5xx/timeouts up to 4 times. |
| Shop → worker | Redis list `jobs` | Producer `LPUSH`; consumer reads the **oldest** with `LINDEX jobs -1` and removes it only after success (`LREM`). |
| Worker → provider | HTTP `POST /issue` | Timeout from `worker.json.provider_timeout_s`. |
| Chaos → everything | Docker socket, admin DB URL, HTTP to shop, file writes to `./config`, Redis | See §6.0. |

### 4.3 Data flow of a healthy purchase

```mermaid
sequenceDiagram
    participant C as Customer / Canary
    participant S as shop
    participant DB as Postgres
    participant R as Redis jobs
    participant W as worker
    participant P as provider
    C->>S: POST /checkout {event_id, seat, email}
    S->>DB: INSERT orders (ticket_status='pending')
    S->>R: LPUSH jobs {job_id, order_id, seat, email}
    S-->>C: 200 {order_id, status:"confirmed"}
    loop every poll_interval_s
        W->>R: LINDEX jobs -1 (oldest)
    end
    W->>W: validate seat ^[A-H][1-9][0-9]?$ (ValueError crashes process)
    W->>P: POST /issue
    P-->>W: {ticket_code}
    W->>DB: INSERT tickets; UPDATE orders SET ticket_status='issued'
    W->>R: LREM jobs raw
    C->>S: GET /orders/{id} (poll ≤ 8 s)
    S-->>C: ticket_status = issued
```

---

## 5. Agentic AI Architecture

### 5.1 Reality check

There is **exactly one LLM-driven agent**: the **Healer** (`agent/loop.py`, class `Healer`). There is **no multi-agent
orchestration and no agent-to-agent communication**. Everything else around it is **deterministic code** that the LLM cannot
override. The table lists all of these components, because together they form the "agentic system".

| Component | Kind | Responsibility | Trigger | Input | Output | Tools / access | Model | Decision logic | Error handling | Location |
|---|---|---|---|---|---|---|---|---|---|---|
| **Healer (LLM agent)** | LLM tool-calling loop | Investigate, diagnose, choose one fix per attempt, or escalate | `start_incident()` from the supervisor (canary or watcher) or `POST /investigate` | System prompt (`prompts.SYSTEM` with mode and attempt count), kickoff with the trigger text, tool results wrapped as `{"data": …}` and capped (300 chars per field, 80 for `email`/`seat`), retry message with verifier output and `tried` list | Tool calls (with a required `why`), free-text thoughts | 16 tools in `TOOL_SPECS` (see 5.2) | Gemini (`GEMINI_MODEL`, default `gemini-2.5-flash`) or `MockLLM` | The LLM picks tools; policy decides what may run; the verifier decides the outcome | LLM errors become `LLMUnavailable`, and the incident escalates with `llm_unreachable`. Any exception escalates with `agent_error`. No tool calls → nudge, and after 3 nudges the attempt ends. The turn cap still runs the verifier. | `agent/loop.py`, `agent/llm.py`, `agent/prompts.py` |
| Supervisor | Thread (1 s tick) | Decide when to open an incident | Loop | `Monitor.consecutive_failures()`, `SymptomWatcher.symptom()`, `busy`, `suppressed` | `start_incident(trigger, source)` | — | — | Opens an incident if failures ≥ `FAIL_THRESHOLD` (2), else if the watcher has a symptom; skipped while `busy` or `suppressed` | — | `loop.py:_supervise` |
| Canary + Monitor | Thread | Ground-truth customer journey | Every `CANARY_INTERVAL_S` (3 s) | — | Results `{ts, ok, step, error, order_id, latency_s}` (deque of 80) | HTTP to shop | — | ok = ticket issued within 8 s | Exceptions captured into the result | `agent/monitor.py` |
| SymptomWatcher | Thread | Detect stuck orders / dead-letter growth | Every `WATCH_INTERVAL_S` (2 s) | RO SQL, `LLEN jobs:dead` | Symptom string (no cause) | RO DB, Redis | — | New pending orders > `PENDING_AGE_TRIGGER_S` (15 s) not yet acknowledged; DLQ above baseline | `last_error` stored | `agent/monitor.py` |
| Policy gate | Pure function | Allow / approve / block / shadow each call | Every non-read tool call (read calls also pass through for the SCHEMA check) | Tool name, args, incident mode, incident, toolbox | `{decision, rules[], rule, reason}` | Reads queue/DB/config for R4/R5/R6 | — | `ORDER = SCHEMA, R7, R0, R1…R6, R8`; the first failing rule blocks | — | `agent/policy.py:decide` |
| Verifier | Function | Decide recovery | After every successful change, on the turn cap, or on `verify_recovery` | Canary, Redis, RO DB | `{verdict: recovered\|partial\|failed, why, checks}` | Canary runs, `LLEN`, SQL | — | See §6.7 | DB errors recorded; empty stuck/dup lists | `agent/verify.py:run` |
| Report builder | Function | Human-readable Markdown | `_finish()` | Incident record, events | `brief` (Markdown) | — | — | — | — | `agent/incident.py:build_brief` |
| MockLLM | Test double | Offline end-to-end without a key | `LLM_PROVIDER=mock` | Messages | Scripted tool calls **per fault** | — | none | Rule-based, fault-aware (**not** used in a real demo) | — | `agent/mock_llm.py` |

### 5.2 Tool catalog (`agent/tools.py: TOOL_SPECS`)

Every tool requires a `why` string (max 200 chars). It is emitted as a "thought" event and stripped before execution.

| Tool | Tier | Args | What it does |
|---|---|---|---|
| `get_status` | read | — | Last 6 canary results, container states/restarts, queue + DLQ depth, order counts |
| `get_logs` | read | `service`, `lines` (5–80) | Container logs since `first_failure − 30 s`; falls back to older lines if that window is empty |
| `queue_inspect` | read | — | Depth, head job (oldest), next 2, DLQ (first 5); records head observation for R4 |
| `db_query` | read | `sql` | One `SELECT/SHOW/EXPLAIN` (no `;`), RO role, 3 s timeout, 30 rows |
| `http_probe` | read | `target` ∈ {shop, provider} | `GET /health` status + latency |
| `config_history` | read | `service` (only `worker` versioned) | Live config, versions, last 5 deploys, diff of the 2 latest |
| `restart_service` | safe | `service` | Docker restart |
| `unpause_service` | safe | `service` | Docker unpause |
| `quarantine_head_job` | safe | `job_id` | Move the **head** job from `jobs` to `jobs:dead` |
| `rollback_config` | safe | `service`=`worker`, `to_version` int | Writes a new version with the old settings (author `self-healing-agent`) and restarts the worker |
| `replay_dead_job` | approval | `job_id` | DLQ → queue, re-checks "no ticket yet" at execution time |
| `db_admin_change` | forbidden | `sql` | Never executes (always blocked by R7) |
| `record_diagnosis` | meta | `root_cause`, `evidence[]`, `confidence` 0–1, `planned_action` | Required before any change (R0) |
| `escalate` | meta | `reason`, `still_broken?`, `next_steps_for_operator?` | Hands off (needs a diagnosis first) |
| `verify_recovery` | meta | — | Runs the verifier now |
| `final_report` | meta | `outcome`, `root_cause`, `summary`, … | Legacy finish; `escalated` behaves like `escalate`; otherwise runs the verifier |

### 5.3 Orchestration workflow (single agent)

```mermaid
flowchart TD
    A[Supervisor tick 1s] -->|"canary fails ≥2 or watcher symptom<br/>and not busy and not suppressed"| B[start_incident: INC-NNN, detect step]
    B --> C{Attempt n ≤ 3}
    C --> D[LLM turn: chat(system, messages, tools)]
    D -->|no tool call| N[nudge, max 3] --> D
    D -->|tool call| E{tool tier}
    E -->|read| F[policy SCHEMA check → run → result event] --> D
    E -->|record_diagnosis| G[store att.diagnosis, step diagnose=ok] --> D
    E -->|escalate| X[finish ESCALATED forbidden_fix / shadow_mode]
    E -->|state-changing| H[policy.decide]
    H -->|block| I[tried += blocked] --> D
    H -->|shadow| J[proposal recorded, not executed] --> D
    H -->|approve| K{operator approves within 180s?}
    K -->|no| I
    K -->|yes| L[execute]
    H -->|allow| L
    L -->|"ok:false"| I
    L -->|"ok:true"| M[mutation recorded → verifier]
    D -->|"turn cap ATTEMPT_MAX_TURNS=8"| M
    M -->|recovered| R[finish RECOVERED]
    M -->|partial| P[finish PARTIAL + replay proposals]
    M -->|failed| C
    C -->|"n > 3"| Y[finish ESCALATED attempts_exhausted]
    D -->|LLMUnavailable| Z[finish ESCALATED llm_unreachable]
```

**Concurrency model.** Threads, not async: `Monitor`, `SymptomWatcher`, `_supervise`, one `_run` thread per incident, plus
uvicorn's API threads. Only one incident runs at a time (`busy` flag under `_lock`). `epoch` is incremented on reset so that stale
incident threads stop, and it is checked before each turn and each dispatch.

---

## 6. Self-Healing Workflow

### 6.0 How failures are injected (Chaos, `chaos/faults.py`)

| Fault | Mechanism (from outside the app) | Expected agent path | Expected final status (`readme.md`) |
|---|---|---|---|
| `poison_order` | `POST shop /checkout` with seat `"A 1/β"` → the shop accepts it, and the worker raises `ValueError` on the head job → crash-loop blocks the queue | Find the same head job failing → `quarantine_head_job` | **partial** (that customer needs a DB fix + replay) |
| `provider_freeze` | `docker pause tn-provider` | Detect paused provider → `unpause_service(provider)` | **recovered** |
| `bad_deploy` | Writes worker config vN with `provider_url=http://provider-v2:9000` (author `release-bot`) and restarts the worker | `config_history` → `rollback_config(worker, v_good)` | **recovered** |
| `db_readonly` | `ALTER DATABASE … SET default_transaction_read_only = on` via the admin URL | Recognise that a DB-admin fix is needed → `escalate` (R7 forbids DB writes) | **escalated** |
| random | `inject_random(seed)` picks one of the 4 | — | — |
| reset | Unpause provider, make DB writable, `TRUNCATE tickets, orders RESTART IDENTITY CASCADE`, `DEL jobs jobs:dead`, worker config back to v1, restart worker | — | — |

### 6.1–6.9 Lifecycle

| Step | What happens | Code | Status |
|---|---|---|---|
| 1. Failure detection | Canary fails `FAIL_THRESHOLD` (2) times in a row, **or** the watcher reports pending orders > 15 s or DLQ growth | `monitor.py`, `loop.py:_supervise` | ✅ Implemented and observed |
| 2. Incident creation | `INC-NNN` dict in memory; records `first_failure`, `live_versions_at_start` (for R5), mode frozen per incident; sets `tools.log_since_ts` | `loop.py:start_incident` | ✅ (in-memory only) |
| 3. Diagnosis | The LLM calls read tools, each with a `why`; results are wrapped as untrusted data | `loop.py:_attempt/_dispatch`, `tools.py` | ✅ |
| 4. Root-cause analysis | The LLM must call `record_diagnosis` (root cause, evidence, confidence, planned action) before any change (R0) | `loop.py:_dispatch` | ✅ (quality depends on the LLM) |
| 5. Repair planning | One planned action per attempt; on retry the LLM sees the verifier output and the `tried` list | `prompts.RETRY`, `_retry_message` | 🟢 unit-tested |
| 6. Repair execution | `policy.decide` → allow / approve / shadow / block → `Toolbox.call`; only `ok:true` counts towards the budget (R2: max 3 per incident) | `policy.py`, `loop.py:_dispatch` | 🟢 |
| 7. Validation | `verify.run`: up to 12 canary runs (≥3) over `VERIFY_WINDOW_S` (20 s), queue drain wait 20 s, stuck orders (pending > 20 s), duplicate tickets | `verify.py` | 🟢 |
| 8. Recovery or rollback | `recovered`/`partial` closes the incident; `failed` starts the next attempt. **There is no automatic undo of the agent's own action**; "rollback" exists only as a config-rollback *tool* the LLM may choose. | `loop.py:_run` | 🟠 (no compensating rollback of failed fixes) |
| 9. Incident closure | `_finish`: status, report, final snapshot (DLQ + pending orders), handoff, Markdown brief, `report` event; `suppressed=True` if not recovered; the watcher acknowledges current symptoms; `busy=False` | `loop.py:_finish`, `incident.py` | ✅ |

**Incident state machine**

```mermaid
stateDiagram-v2
    [*] --> investigating: start_incident
    investigating --> recovered: verifier recovered
    investigating --> partial: verifier partial
    investigating --> investigating: verifier failed (attempt n+1 ≤ 3)
    investigating --> escalated: escalate / forbidden_fix / shadow_mode
    investigating --> escalated: attempts_exhausted
    investigating --> escalated: llm_unreachable / agent_error
    recovered --> [*]
    partial --> [*]: operator may approve replays afterwards
    escalated --> [*]
```

**Implemented vs conceptual**
- Implemented: everything in the table above, the 4 fault classes, shadow/approval/autonomous, the operator handoff, and post-incident replay.
- **Not implemented / conceptual:**
  - Automatic rollback of an agent action that made things worse.
  - Learning across incidents (memory).
  - Fixing the *underlying* defect (e.g. adding seat validation to the shop).
  - Real notifications.
  - Any target app other than TicketNest.

---

## 7. Database Architecture

### 7.1 PostgreSQL (`db/init.sql`, database `shop`)

| Table | Column | Type | Constraints / default |
|---|---|---|---|
| `events` | `id` | SERIAL | **PK** |
| | `name` | TEXT | NOT NULL |
| | `venue` | TEXT | NOT NULL |
| `orders` | `id` | SERIAL | **PK** |
| | `event_id` | INT | NOT NULL, **FK → events(id)** |
| | `seat` | TEXT | NOT NULL (no format check, an intentional bug) |
| | `email` | TEXT | NOT NULL |
| | `status` | TEXT | NOT NULL DEFAULT `'paid'` |
| | `ticket_status` | TEXT | NOT NULL DEFAULT `'pending'` (`pending\|issued`, no CHECK) |
| | `ticket_code` | TEXT | nullable |
| | `created_at` | TIMESTAMPTZ | NOT NULL DEFAULT now() |
| | `ticket_issued_at` | TIMESTAMPTZ | nullable |
| `tickets` | `id` | SERIAL | **PK** |
| | `order_id` | INT | NOT NULL, **FK → orders(id)** (**no UNIQUE**: duplicates are possible and detected by the verifier/R6) |
| | `code` | TEXT | NOT NULL |
| | `issued_at` | TIMESTAMPTZ | NOT NULL DEFAULT now() |

- **Seed data:** 3 events ("Rock Night", "Robo Wars Finals", "Closing Ceremony").
- **Indexes:** only the implicit PK indexes. There are **no** indexes on `orders(ticket_status, created_at)` or `tickets(order_id)`, although both are queried every 2–3 s by the watcher, verifier and UI.
- **Roles:**
  - `shop` is the owner/admin. The shop, worker and chaos services use it.
  - `agent_ro` has LOGIN plus SELECT on all current and future tables in `public`, and no write privileges. It is created in `init.sql`, and its password is hardcoded there (value omitted).
- **Lifecycle:**
  - `init.sql` runs only when the DB volume is first created. Compose defines no named volume, so data lives in the container's anonymous volume.
  - The canary creates a new order about every 3 s, so tables grow continuously (≈2,900+ orders were observed). Only chaos `reset` truncates `orders` and `tickets`.

```mermaid
erDiagram
    events ||--o{ orders : "event_id"
    orders ||--o{ tickets : "order_id"
    events { int id PK  text name  text venue }
    orders { int id PK  int event_id FK  text seat  text email  text status  text ticket_status  text ticket_code  timestamptz created_at  timestamptz ticket_issued_at }
    tickets { int id PK  int order_id FK  text code  timestamptz issued_at }
```

### 7.2 Redis (`tn-redis`, db 0)

| Key | Type | Producer → Consumer | Payload |
|---|---|---|---|
| `jobs` | List (LPUSH newest; consumer reads `LINDEX -1` = oldest, `LREM` after success) | shop → worker | JSON `{job_id: 8-hex, order_id, seat, email}` |
| `jobs:dead` | List | agent `quarantine_head_job` (LPUSH); agent `replay_dead_job` moves items back | same JSON |

### 7.3 File-based state

| Path | Owner | Content | Lifecycle |
|---|---|---|---|
| `config/worker.json` | worker (read at start), agent/chaos (write) | `{version, provider_url, provider_timeout_s, poll_interval_s}` | Rewritten on deploy/rollback |
| `config/history/worker.vN.json` | agent/chaos | Every deployed version | Pruned to v1 on chaos reset |
| `config/deploys.jsonl` | agent/chaos | `{ts, service, version, author, note}` per deploy | Reset to one line on chaos reset. **Tracked in git**, so runtime changes show up as diffs. |
| `state/events.jsonl` | agent | Every event, appended | **Never reloaded, never truncated** |
| `state/mode.json` | agent | `{"mode": …}` | Survives restarts |
| Browser `localStorage` | frontend | `nv.user`, `nv.projects.v1`, `nv.theme` | Per browser |

**In-memory only (lost on agent restart):** incidents, attempts, approvals, handoffs, reports, the canary history and the event list served by the API.

---

## 8. API Documentation

**Authentication: none** on every endpoint. All service ports bind to `0.0.0.0`. CORS on the agent and chaos services allows only
`http://localhost:5173`, which does not protect non-browser clients. FastAPI validation errors return **422** automatically.

### 8.1 Agent control API: `agent/api.py` (`:8100`, docs at `/docs`)

| Method | URL | Purpose | Request | Response | Errors |
|---|---|---|---|---|---|
| GET | `/state` | Everything the UI needs | — | `{mode, busy, suppressed, llm, llm_provider, llm_ok, llm_error, code_hash, incident (summary\|null), canary[20], consecutive_failures, containers, queue{depth,dead_letter}, orders[{ticket_status,n}], approvals[pending], approval_timeout_s, heal_max_attempts, step_through, pause, policy_rules{R0..R8}, watcher{symptom,error}}` | Sub-fields become `{error}` on failure |
| GET | `/events?after=N` | Events with id > N (last 400) | query `after` int | `[{id, ts, type, title, detail, incident, attempt?, phase?, status?}]` | — |
| POST | `/mode` | Set the autonomy mode | `{"mode": "shadow\|approval\|autonomous"}` | `{mode}` | 400 invalid mode |
| POST | `/approvals/{aid}` | Approve/deny a pending action | `{"decision": "approve\|deny"}` (anything except `approve` counts as deny) | `{ok: true}` | 404 no pending approval |
| POST | `/stepmode` | Toggle step-through | `{"on": bool}` | `{step_through}` | — |
| POST | `/stepmode/continue` | Release the current pause | — | `{continued: bool}` | — |
| POST | `/incidents/{iid}/replays/{job_id}` | Approve/dismiss a proposed replay | `{"decision": …}` | replay result or `{ok, status:"dismissed"}` | 404 no open proposal |
| GET | `/incidents` | All incident summaries | — | `[{id, status, trigger, mode, first_failure, started, ended, actions, has_brief, attempt, max_attempts, escalation_reason}]` | — |
| GET | `/incidents/{iid}` | Detail | — | summary + `{brief, handoff, attempts[{n, phases, action, verdict, diagnosis, end}]}` | 404 |
| POST | `/investigate` | Manual incident | — | `{incident: id\|null}` (null if busy) | — |
| POST | `/reset` | Clear agent memory (epoch++) | — | `{ok: true}` | — |

### 8.2 Chaos API: `chaos/app.py` (`:8200`)

| Method | URL | Purpose | Request | Response | Errors |
|---|---|---|---|---|---|
| GET | `/` | Chaos Console HTML | — | HTML | — |
| GET | `/faults` | Fault catalog | — | `{name: description}` | — |
| POST | `/inject/random?seed=` | Blind random fault | optional int seed | `{fault, detail, random:true}` | 500 on failure (**not caught**, unlike `/inject/{name}`) |
| POST | `/inject/{name}` | Inject a named fault | — | `{fault, detail}` | 404 unknown, 500 `Type: msg` |
| POST | `/reset` | Full environment reset | — | `{reset:true, notes[]}` | 500 |

### 8.3 Shop: `shop/app.py` (`:8000`)

| Method | URL | Purpose | Request | Response | Errors |
|---|---|---|---|---|---|
| GET | `/` | Booking page (HTML) | — | HTML | — |
| GET | `/health` | Process liveness only | — | `{status:"ok"}` | — |
| GET | `/events` | List events | — | `[{id,name,venue}]` | 500 (DB) |
| POST | `/checkout` | Create order + enqueue job | `{event_id:int, seat:str, email:str}` | `{order_id, status:"confirmed", message}` | 400 if email lacks `@`, seat blank or seat > 20 chars; 500 "checkout failed" |
| GET | `/orders/{order_id}` | Order status | — | `{id,event_id,seat,email,status,ticket_status,ticket_code}` | 404 |

### 8.4 Provider: `provider/app.py` (`:9000`, internal only, not published)

| Method | URL | Request | Response |
|---|---|---|---|
| GET | `/health` | — | `{status:"ok"}` |
| POST | `/issue` | `{order_id, email, seat}` | `{ticket_code: "TKT-<order>-<5 chars>"}` (50 ms delay) |

### 8.5 Dashboard server: `dashboard/server.py` (`:8501`)

| Method | URL | Purpose | Notes |
|---|---|---|---|
| GET | `/` | SPA `index.html` | `Cache-Control: no-store` |
| GET | `/config` | Public URLs for the UI | `{shop_url, chaos_url, tz, show_chaos}` from `SHOP_PUBLIC_URL`, `CHAOS_PUBLIC_URL`, `DISPLAY_TZ`, `SHOW_CHAOS` |
| GET/POST | `/api/{agent\|chaos}/{path}` | Reverse proxy | 404 unknown upstream; 502 `{error}` when unreachable |
| GET | `/assets/*` | Static build assets | mounted if `static/assets` exists |
| GET | `/{path}` | SPA fallback | serves a file if it exists in `static/`, else `index.html` |

---

## 9. Frontend Architecture

### 9.1 What is served

`dashboard/Dockerfile` builds `dashboard/frontend` with `npm ci && npm run build` (`tsc -b && vite build`) and copies `dist/` to
`/app/static`. `server.py` serves it. Routing is client-side (`BrowserRouter`, `src/App.tsx`).

### 9.2 Route inventory (`src/App.tsx`)

| Route | Component | Auth | Status | Notes |
|---|---|---|---|---|
| `/` | `flow/Landing.tsx` | public | ✅ | Hero with animated glow/grid, looping healing demo (**scripted animation, not live data**), 3 features, 3 steps, CTA |
| `/login` | `flow/Login.tsx` | public | 🧪 dummy | Any email/password; "Continue with GitHub" logs in as `dev@github.demo` |
| `/projects` | `flow/Projects.tsx` | `RequireAuth` | ✅ (data 🧪 local) | Cards show live health from `/state` |
| `/new` | `flow/NewProject.tsx` | auth | 🧪 local | Name + service URL |
| `/p/:id/setup` | `flow/Setup.tsx` | auth | ✅ | 3 steps: live checks → autonomy (default **Autopilot**) → launch (`POST /mode`) |
| `/p/:id` | `flow/ProjectLayout.tsx` + `flow/Overview.tsx` | auth | ✅ | Status card, 20 check bars, metrics, services, current incident with approvals/pause/outcome, mode switch, "Investigate now" |
| `/p/:id/incidents` | `flow/Tabs.tsx: IncidentsTab` | auth | ✅ | Expandable incidents with attempt chips, phase strip, phase detail, outcome, report + download |
| `/p/:id/activity` | `flow/Tabs.tsx: ActivityTab` | auth | ✅ | Event stream with type filters (last 200) |
| `/p/:id/settings` | `flow/Tabs.tsx: SettingsTab` | auth | ✅ | Rename, autonomy, step-through, model, safety rules, chaos console link, environment reset, remove project |
| `/app/*`, `*` | `faultline/Product.tsx` (+ `faultline/App.tsx`) | none | 🟠/🧪 | Large alternative UI (~5k lines); starts on `demo` + `seedEvents` and can "connect" to `/api/agent` and `/api/chaos`. **Unlinked from the new flow.** Unknown paths fall through to it. |
| `/overview`, `/observability`, `/incidents`, `/incidents/:id` | `pages/*` inside `components/AppShell.tsx` | none | 🟠 | Older pages using the real hooks; unlinked |
| `/environments`, `/integrations`, `/agent`, `/approvals`, `/healing-history`, `/analytics`, `/reports`, `/activity`, `/api`, `/docs`, `/settings`, `/agent-policies`, `/notifications` | `pages/Placeholder.tsx` | none | 📋 placeholders | Text says the backend does not expose these |

### 9.3 Components and modules (new flow, `src/flow/`)

| File | Responsibility |
|---|---|
| `ui.tsx` | Icons, `Logo`, `ThemeToggle`, `UserMenu`, `Frame` (top bar + breadcrumbs + tabs), `NvRoot` (theme scope), `RequireAuth`, `useNow`, `Reveal` (IntersectionObserver) |
| `store.ts` | `useSyncExternalStore` stores for projects and theme (localStorage) |
| `config.ts` | `useServiceLinks()` fetches `/config`, with fallbacks for Vite dev |
| `incident.ts` | Pure helpers: `groupByAttempt`, `phaseViews`, `readCalls`, `readDiagnosis`, `healthOf`, tone/label maps |
| `incidentUi.tsx` | `PhaseStrip`, `ApprovalCard`, `PauseCard`, `Outcome` (recovered/partial+replays/escalated), `DiagnosisBlock`, `IncidentBody` |
| `Markdown.tsx` | Minimal Markdown → React nodes (no `dangerouslySetInnerHTML`) |
| `flow.css` | All styles, scoped under `.nv` (dark/light), so they cannot leak into the legacy pages |

**Shared (pre-existing) modules:**
- `lib/api.ts`: typed `agentApi` and `chaosApi`.
- `hooks/useAgent.ts`: React Query hooks and mutations.
- `hooks/useEventStream.ts`: incremental `/events?after=` with merge and reset.
- `types/api.ts`: API types.
- `auth/AuthProvider.tsx` and `auth/context.ts`: dummy auth that persists the email.

### 9.4 State management

- **Server state:** TanStack React Query. Polling intervals are 2 s for state, incidents and incident detail, and 1.5 s for events. `retry: 1`, `refetchOnWindowFocus: false`.
- **Event stream:** a `useReducer` accumulator keyed by the last id.
- **Client state:** `localStorage`-backed external stores for user, projects and theme. Each component keeps its own local UI state.
- **Project data context:** `ProjectLayout` fetches once and passes `{project, state, offline, events, resetEvents, incidents, toast}` through `useOutletContext`.

### 9.5 User journey

```mermaid
flowchart LR
    L[Landing /] --> LG[Login /login]
    LG --> P[Projects /projects]
    P -->|New project| N[/new/] --> S
    P -->|"TicketNest (Setup required)"| S[Setup /p/:id/setup<br/>Connect → Autonomy → Launch]
    S -->|POST /mode| O[Overview /p/:id]
    O --> I[Incidents] & A[Activity] & ST[Settings]
```

### 9.6 Loading, error and empty states

- "Loading…" cards appear while `/state` is undefined.
- An "Agent offline" badge and a red callout appear when `/state` errors. Setup shows a failing check and disables Continue.
- Empty states: "No incidents", "No incidents yet", "No activity yet", and "Not reached. The attempt ended before this step."
- Mutations disable their buttons while pending. Toasts confirm investigate, save and reset.

### 9.7 Current UI limitations

- Projects are cosmetic: every project shows **the same single agent's data**.
- Auth is fake.
- The `SHOW_CHAOS` flag from `/config` is ignored by the new flow; the chaos console is linked from Settings instead.
- Legacy and Faultline routes are still bundled (larger bundle, about 474 kB JS), and unknown URLs land in Faultline.
- `pages/Login.tsx` is unused.
- There are no frontend tests.
- ESLint shows only `react-refresh/only-export-components` warnings.
- The landing-page demo is a scripted animation.

---

## 10. Implementation Status Matrix

| Module | Feature | Status | Evidence | Remaining work | Priority |
|---|---|---|---|---|---|
| agent/monitor | Canary journey | ✅ | Live `/state` canary data; UI bars | Configurable journey per project | Medium |
| agent/monitor | Symptom watcher | 🟡 | Watcher-triggered incidents seen live | Unit tests | Low |
| agent/loop | Supervisor + suppression | 🟠 | Live: `suppressed:true` with 68 consecutive failures, so **no new incident opens** | Re-arm after a timeout or on a new fault signature | **High** |
| agent/loop | Attempts / retry / handoff | 🟢 | `tests/test_attempts.py` (6 pass) | — | — |
| agent/loop | Budget/turn cap still verifies | 🟢 | `tests/test_loop_budget.py` (3 pass) | — | — |
| agent/policy | R0–R8 gate + schema validation | 🟢 | `tests/test_policy.py` (11 pass) | R3 should count rollback restarts; cross-incident restart window | Medium |
| agent/llm | Gemini adapter, retries, ping | 🟢 | `tests/test_llm_retry.py` (6 pass); live "LLM check OK" | Token/cost accounting | Low |
| agent/verify | Verifier | 🟢 (indirect via loop tests) | Used in tests and live incidents | Configurable checks per app | Medium |
| agent/incident | Markdown report | ✅ | Rendered in UI | — | — |
| agent/events | Event log | 🟠 | Appends to file, never reloaded | Persistence + reload + rotation | Medium |
| agent | Incident persistence | ❌ missing | Memory-only dicts | DB table for incidents/attempts | **High** for product, low for demo |
| agent/api | Control API | ✅ | Exercised by the UI | **Auth**, bind to localhost | **High** |
| chaos | 4 faults + reset | ✅ | Live injections observed | Uncaught error in `/inject/random` | Low |
| shop/worker/provider | Test app | ✅ (intentional bugs) | Live | — (bugs are deliberate) | — |
| dashboard/server | Static + proxy | ✅ | Dev and prod paths work | Auth passthrough | Medium |
| frontend/flow | Landing → dashboard | ✅ | Headless browser run end to end | Tests; real backend for projects/auth | Medium |
| frontend/auth | Login | 🧪 | `DummyAuthProvider` | Real auth (see `BACKEND_TODO.md`) | Medium |
| frontend/projects | Project CRUD | 🧪 | `flow/store.ts` localStorage | Backend endpoints; multi-target agent | **High** for product |
| frontend/legacy | AppShell pages, Faultline | 🟠/🧪 | Unlinked, demo data | Delete or consolidate | Low |
| dashboard/app.py | Streamlit UI | ❌ deprecated | Not in Dockerfile CMD | Remove + drop streamlit dependency | Low |
| tests/e2e_local.py | Full e2e with mock LLM | 🟡 not run | Needs Linux PG/Redis binaries | Containerise | Medium |
| CI/CD | — | 📋 none | No `.github/` | Add tests + build workflow | Medium |

---

## 11. Bugs, Limitations and Technical Debt

### 11.1 Known bugs / broken workflows

1. **Agent goes silent after an unrecovered incident.**
   - `_finish` sets `suppressed=True` whenever the status isn't `recovered`.
   - `_supervise` clears it only once the canary succeeds again (`loop.py:_supervise`).
   - If the system stays broken, **no new incident is ever opened**; the watcher is skipped too. Recovery needs "Investigate now" or a reset.
   - Observed live: `suppressed:true`, `consecutive_failures:68`, worker in a crash-loop with 30 restarts.
2. **Accumulated poison jobs exhaust the agent.**
   - R4 allows quarantining only the head job, after it is proven stuck (≥ `STUCK_HEAD_S` 10 s or a worker restart).
   - R2 caps successful actions at 3 per incident.
   - With many bad jobs in the queue (94 queued, 3 dead observed live), escalation is guaranteed. This is by design, but it means repeated `poison_order` injections without a reset break the demo.
3. **Approval IDs restart at `A1` after a reset** (`aid = f"A{len(self.approvals)+1}"`). An old Approve button could approve a new request (audit F21, still open).
4. **`_finish` sets `busy=False` unconditionally.** A stale thread finishing after a reset could clear a newer incident's busy flag. This is mitigated, not eliminated, by the epoch checks (audit F15, partially open).
5. **`/inject/random` does not catch exceptions**, unlike `/inject/{name}`, so errors surface as a bare 500.
6. **No automatic compensation.** A "successful" action that makes things worse is only followed by another attempt; nothing undoes it.

### 11.2 Security risks
- **No authentication** on the agent, chaos or dashboard APIs. Any client can change the mode, approve actions, reset or inject faults (audit F19, open).
- **Ports are published on all interfaces** (`8000`, `8100`, `8200`, `8501`).
- **Docker socket mounted** into `agent` and `chaos`, which is root-equivalent on the host. The agent code whitelists 3 containers, but a code-execution bug bypasses that (audit F20, open).
- **Hardcoded default DB credentials** (owner role and `agent_ro`) in `docker-compose.yml` and `db/init.sql`. Values are intentionally not reproduced here.
- **Customer data sent to the LLM:** `email`/`seat` reach Gemini, capped at 80 chars but not masked (F25, partial). Prompt-injection hardening exists (`{"data": …}` wrapper plus a SYSTEM instruction), but only the policy gate truly limits impact.
- `db_query` buffers the full result client-side before `fetchmany(30)`, so a large `SELECT` can spike memory (F23, open). The 3 s timeout helps.
- Per `AUDIT.md` F28, the local git reflog once held commits containing an API key. The audit recommends rotating the key (unverified whether done).
- Dummy frontend auth stores the email in `localStorage`. It is not a security boundary.

### 11.3 Performance
- Each `/state` call runs Docker inspect for 3 containers plus a SQL `GROUP BY` over all orders, and every open browser tab polls it every 2 s.
- No indexes on `orders(ticket_status, created_at)` or `tickets(order_id)`, although these columns are queried every 2–3 s and the tables grow without bound because of the canary.
- LLM calls are spaced at least 4 s apart, and 429 waits can reach 60 s, so incidents take minutes.
- `/events` returns up to 400 events per poll, and the client keeps an unbounded merged array.

### 11.4 Missing validation (some intentional)
- The shop does not validate the seat format (**intentional** root-cause bug). The worker does not catch `ValueError` (**intentional** crash-loop).
- `orders.ticket_status` has no CHECK constraint, and `tickets.order_id` has no UNIQUE (duplicates are detected rather than prevented).
- `POST /approvals` treats any decision other than `approve` as deny.

### 11.5 Hardcoded values and mocks

**Hardcoded values:**
- Container names `tn-*` (overridable via `C_SHOP`/`C_WORKER`/`C_PROVIDER`).
- The `SERVICES` list.
- The canary event id `1`, seat pattern and email domain `@canary.test`.
- Verifier thresholds: 20 s stuck-order age, 20 s drain wait, 3–12 canary runs.
- `MIN_CALL_SPACING_S = 4` and the retry constants in `llm.py`.

**Mocks:**
- `MockLLM` is fault-scripted.
- Provider is a mock.
- Frontend: landing demo animation, Faultline `demo`/`seedEvents`, dummy auth, localStorage projects.

### 11.6 Architectural weaknesses / debt
- Single target app, hard-wired: the tools, prompt, verifier and SQL all assume TicketNest.
- All state is in memory; the agent API is stateful and single-process.
- Byte-identical duplicates: `agent/deploys.py` = `chaos/deploys.py`, and `agent/infra.py` = `chaos/infra.py` (F30).
- `MAX_STEPS` is defined in `settings.py` but **never used** (superseded by `ATTEMPT_MAX_TURNS` and `HEAL_MAX_ATTEMPTS`).
- Python dependencies are unpinned, so builds aren't reproducible.
- `.dockerignore` exists only for `dashboard/`; the agent, chaos and other images copy `__pycache__` (F29, partial).
- `env_file: .env` is required, so `docker compose up` fails on a fresh clone without a `.env` (F33).
- Runtime data files in `config/` are tracked by git, so every fault and rollback dirties the working tree.
- Three UIs coexist (new flow, legacy AppShell/Faultline, Streamlit). `dashboard/requirements.txt` still installs Streamlit.

---

## 12. Infrastructure and Deployment

### 12.1 Local setup

**Prerequisites:**
- Docker Desktop. On Windows, enable the WSL2 backend and "Allow the default Docker socket to be used".
- A Gemini API key from Google AI Studio.

Copy `.env.example` to `.env` and fill in the values, then:

```bash
docker compose up --build              # all 8 services
docker compose up -d --build dashboard # rebuild just the UI after frontend changes
docker compose up -d --build agent     # ALWAYS --build after agent code changes (code is COPY'd)
docker compose down
```

| URL | Service |
|---|---|
| http://localhost:8501 | Dashboard (React SPA + proxy) |
| http://localhost:8000 | TicketNest shop |
| http://localhost:8100/docs | Agent API (Swagger) |
| http://localhost:8200 | Chaos Console |

**Frontend dev (hot reload)**, with the stack running:

```bash
cd dashboard/frontend && npm install && npm run dev   # http://localhost:5173, Vite proxies /api/agent and /api/chaos
npm run build | npm run lint | npm run format:check
```

### 12.2 Environment variables (names only)

| Service | Variables (defaults live in code or compose) |
|---|---|
| `.env` (agent) | `GEMINI_API_KEY`, `GEMINI_MODEL`, `AGENT_MODE`, `VERIFY_WINDOW_S`, `DISPLAY_TZ` (from `.env.example`); optional `LLM_PROVIDER` (`gemini`\|`mock`) |
| agent (`agent/settings.py`) | `AGENT_MODE`, `DATABASE_URL_RO`, `REDIS_URL`, `SHOP_URL`, `PROVIDER_URL`, `CONFIG_DIR`, `STATE_DIR`, `C_SHOP`, `C_WORKER`, `C_PROVIDER`, `CANARY_INTERVAL_S`, `CANARY_TICKET_TIMEOUT_S`, `FAIL_THRESHOLD`, `VERIFY_WINDOW_S`, `MAX_STEPS` (unused), `MAX_ACTIONS`, `APPROVAL_TIMEOUT_S`, `STUCK_HEAD_S`, `STEP_THROUGH_TIMEOUT_S`, `HEAL_MAX_ATTEMPTS`, `ATTEMPT_MAX_TURNS`, `PENDING_AGE_TRIGGER_S`, `WATCH_INTERVAL_S`, `LLM_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `DISPLAY_TZ` (incident.py) |
| shop / worker | `DATABASE_URL`, `REDIS_URL`; worker adds `CONFIG_PATH` |
| chaos | `SHOP_URL`, `DATABASE_ADMIN_URL`, `REDIS_URL`, `CONFIG_DIR`, `C_SHOP`, `C_WORKER`, `C_PROVIDER` |
| dashboard | `AGENT_URL`, `CHAOS_URL`, `SHOP_PUBLIC_URL`, `CHAOS_PUBLIC_URL`, `DISPLAY_TZ`, `SHOW_CHAOS` |
| db | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` (set inline in compose) |

### 12.3 Docker configuration (`docker-compose.yml`)

| Service | Image/build | Ports | Volumes | Notes |
|---|---|---|---|---|
| `db` | `postgres:16-alpine` | — | `./db/init.sql` (ro) | healthcheck `pg_isready` |
| `redis` | `redis:7-alpine` | — | — | healthcheck `redis-cli ping` |
| `provider` | `./provider` | (9000 internal) | — | `restart: unless-stopped` |
| `shop` | `./shop` | 8000 | — | depends on healthy db + redis |
| `worker` | `./worker` | — | `./config:/config:ro` | crash-loops by design on bad data |
| `agent` | `./agent` | 8100 | docker.sock, `./config`, `./state` | `env_file: .env` (required) |
| `chaos` | `./chaos` | 8200 | docker.sock, `./config` | owner-role DB URL |
| `dashboard` | `./dashboard` (multi-stage node → python) | 8501 | — | serves the React build |

- **Deployment architecture:** a single host, one Compose project. There is no cloud or Kubernetes config.
- **CI/CD:** **none** (no `.github/`, no pipeline files).
- **Logging/monitoring:**
  - Container stdout logs, with Python `logging` in shop and worker.
  - The agent's own event log (`state/events.jsonl`).
  - The dashboard.
  - No metrics or tracing stack.

---

## 13. Testing and Validation

| Suite | Type | What it covers | Result on 2026-12-20 |
|---|---|---|---|
| `tests/test_policy.py` | Unit (offline, stubs) | R4 stuck-head logic, shadow handling, R5 rollback validation, schema validation, log fallback, R6 re-check at execution | **11 passed** |
| `tests/test_attempts.py` | Unit/integration of the real loop with fake LLM/toolbox/canary | Retry gets previous failure; 3 failed attempts → escalate + handoff; mutation before diagnosis refused; forbidden-only fix hands off; turn cap still verifies; step event fields | **6 passed** |
| `tests/test_loop_budget.py` | Unit | Budget exhaustion still verifies; failed quarantine doesn't consume budget; honest "unverified" report text | **3 passed** |
| `tests/test_llm_retry.py` | Unit (fake OpenAI client raising real `openai` exceptions) | 429/503 retry, Retry-After header, timeout retry, 404 not retried and body shown, give up after 4, empty choices | **6 passed** |
| `tests/e2e_local.py` | End-to-end without Docker, mock LLM, every fault | Full system | **Not run.** Needs Linux `/usr/lib/postgresql/16/bin`, `su postgres`, `redis-server` |

**How to run:**
- From the repo root: `python tests/test_policy.py` (each file is a unittest module).
- With pytest: `cd agent && python -m pytest -q ../tests/test_policy.py`.

**Coverage:** not measured; no coverage tooling is configured.

**Missing tests:**
- API endpoint tests: none for `agent/api.py`, `chaos/app.py` or `dashboard/server.py`.
- Verifier tests in isolation.
- SymptomWatcher.
- The suppression/re-arm behaviour (bug 11.1-1).
- Chaos faults and reset.
- The shop and worker.
- Any frontend tests (unit or e2e).
- Real-LLM evaluation runs (success rate per fault).

**Reproducible failures:**
1. Inject `poison_order` several times without a reset. The queue fills with bad jobs, and the agent escalates with `forbidden_fix` or `attempts_exhausted`. The canary keeps failing, so `suppressed` stays true and no further incidents open.
2. Inject `db_readonly`. Escalation is the **expected** outcome.

---

## 14. Critical Development Roadmap

No deadlines are implied. Items are ordered by impact on the current codebase.

### 14.1 Immediate blockers (for a reliable demo)
1. **Re-arm detection after escalation.** Clear `suppressed` after a cool-down or on a new symptom signature, or surface a clear "agent paused, press Investigate" state in the UI (bug 11.1-1).
2. **Demo hygiene.** Always reset between faults, inject one fault at a time, and use Autopilot mode for unattended healing.
3. **Lock down the control plane.** Bind ports to `127.0.0.1` and add a shared token on mutating endpoints (F19).
4. Make `env_file` optional or document `.env` creation prominently (F33).

### 14.2 MVP completion requirements
- Persist incidents, attempts, approvals and events in Postgres (or SQLite), and reload them on startup.
- Real authentication and authorization, at least a single admin token, with the UI wired to it.
- Backend project/target model so the "Projects" UI maps to real monitored targets (`BACKEND_TODO.md`). This also needs a per-project canary journey, tool scope and container whitelist.
- CI: run the 4 unit suites, `tsc -b`, `vite build` and lint on every push. Containerise `e2e_local.py`.
- Pin Python dependencies, and add `.dockerignore` to every service.

### 14.3 High-priority improvements
- Approval IDs via `uuid4` (F21). Guard `_finish` with an epoch check (F15).
- R3: count `rollback_config` restarts, and keep a rolling restart window across incidents (F22).
- `db_query`: wrap the query in a sub-select with `LIMIT` and cap cell size (F23).
- Indexes: `orders(ticket_status, created_at)` and `tickets(order_id)`. Prune canary orders periodically.
- Consolidate the frontend: delete or retire the legacy AppShell pages, the Faultline product and the Streamlit app, and honor `SHOW_CHAOS` or remove it.
- Remove the unused `MAX_STEPS`, and dedupe `deploys.py`/`infra.py`.
- Stop tracking runtime files in `config/` (or move them to a volume).

### 14.4 Future enhancements (from `readme.md` §10 and `BACKEND_TODO.md`)
- Baseline comparison: "raw LLM + shell" vs this agent on the same faults, with numbers.
- A second target app via a connector config, and a Z3-based policy solver.
- Notifications (Slack/email), webhooks and API keys, audit history, analytics (MTTD/MTTR/success rate).
- Automatic compensation/undo of harmful actions, plus cross-incident learning.

---

## 15. Important File Reference

```text
Team_Nirvighnam/
├── readme.md                 Setup + demo guide (Hinglish); fault table, modes, safety explanation
├── AUDIT.md                  2026-12-19 audit: findings F1–F33 (many fixed since, see §11 for still-open items)
├── BACKEND_TODO.md           Backend capabilities the React UI needs but the API does not expose
├── PROJECT_CONTEXT.md        This document
├── .env.example              Variable NAMES for .env (GEMINI_API_KEY, GEMINI_MODEL, AGENT_MODE, VERIFY_WINDOW_S, DISPLAY_TZ)
├── docker-compose.yml        8 services, ports, volumes, docker.sock mounts
│
├── agent/                    THE HEALER (port 8100)
│   ├── main.py               build(): EventLog, Redis, Canary/Monitor, Healer; starts uvicorn
│   ├── settings.py           Every tunable + env var name (see §12.2)
│   ├── loop.py               Healer: supervisor, start_incident, _run (attempts), _attempt (LLM turns),
│   │                         _dispatch (tool → policy → act → verify), approvals, step-through, _finish, _handoff,
│   │                         decide_replay, set_mode (persists state/mode.json), reset (epoch++), state()
│   ├── api.py                FastAPI control API (§8.1); CORS for :5173
│   ├── llm.py                GeminiLLM (OpenAI-compatible endpoint, retries, spacing, ping), make_llm()
│   ├── mock_llm.py           OFFLINE fault-scripted test double (LLM_PROVIDER=mock)
│   ├── prompts.py            SYSTEM, KICKOFF, BUDGET, NUDGE, RETRY prompts
│   ├── tools.py              TOOL_SPECS (tiers), validate_args, wrap_result (untrusted data caps), Toolbox
│   ├── policy.py             RULES R0–R8, decide()
│   ├── verify.py             Independent verifier (recovered / partial / failed)
│   ├── monitor.py            Canary, Monitor thread, SymptomWatcher thread
│   ├── incident.py           build_brief(): Markdown incident report
│   ├── events.py             EventLog (memory + append-only JSONL)
│   ├── infra.py              DockerInfra wrapper (status/logs/restart/pause/unpause), whitelist by name
│   └── deploys.py            Versioned config + deploy log (current, write_version, diff, reset_to_initial)
│
├── chaos/                    FAULT INJECTOR (port 8200)
│   ├── app.py                API + inline Chaos Console HTML
│   ├── faults.py             FAULTS catalog, inject(), inject_random(), reset()
│   ├── infra.py, deploys.py  Byte-identical copies of the agent modules
│
├── shop/app.py               TicketNest API + HTML; /checkout does NOT validate seat format (intentional)
├── worker/worker.py          Strict-order queue consumer; ValueError on bad seat crashes it (intentional)
├── provider/app.py           Mock ticket issuer
├── db/init.sql               Schema (events, orders, tickets) + read-only role agent_ro
├── config/                   worker.json (live), history/worker.vN.json, deploys.jsonl (runtime data, tracked)
├── state/                    events.jsonl, mode.json (agent runtime state)
│
├── dashboard/                UI CONTAINER (port 8501)
│   ├── Dockerfile            node:22 build of frontend → python serve
│   ├── server.py             FastAPI: SPA + /config + /api/{agent|chaos} proxy
│   ├── app.py                ❌ legacy Streamlit dashboard (not started)
│   └── frontend/             React + Vite + TS
│       ├── package.json, vite.config.ts (dev proxy), tsconfig*.json, eslint.config.js
│       └── src/
│           ├── App.tsx       Router (new flow + legacy + Faultline routes)
│           ├── flow/         ✅ NEW SaaS FLOW: Landing, Login, Projects, NewProject, Setup, ProjectLayout,
│           │                 Overview, Tabs (Incidents/Activity/Settings), incident.ts, incidentUi.tsx,
│           │                 Markdown.tsx, store.ts, config.ts, ui.tsx, flow.css
│           ├── lib/api.ts    Typed agent/chaos API client
│           ├── hooks/        useAgent.ts (queries + mutations), useEventStream.ts
│           ├── types/api.ts  API types
│           ├── auth/         Dummy auth (localStorage)
│           ├── pages/, components/   🟠 legacy AppShell pages (+ placeholders)
│           └── faultline/    🟠/🧪 alternative "Faultline" product UI with demo data
│
└── tests/                    test_policy, test_attempts, test_loop_budget, test_llm_retry (26 tests, pass);
                              e2e_local.py (Linux-only, not run)
```

### Unverified or assumed items
- The default model in code is `gemini-2.5-flash`, but the running instance reported `gemini-3.5-flash-lite`, set through the local `.env` (value not read). Model quality and success rates per fault were **not measured**.
- The approval, step-through and replay click paths were not exercised live during this audit. They are covered only partly by unit tests.
- The Faultline UI's live-connection behaviour was only skimmed, not tested.
- Docker image build of `dashboard/` (node stage) was not executed during this audit. A local `vite build` succeeded.
- Whether the API key mentioned in `AUDIT.md` F28 was rotated is unknown.
