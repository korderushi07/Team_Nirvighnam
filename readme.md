<div align="center">

# Nirvighnam: Self-Healing SRE Agent

### An autonomous, policy-gated self-healing agent for system reliability

**Detect. Diagnose. Remediate. Verify.**

</div>

Nirvighnam is an AI agent that investigates production failures, applies only safe and whitelisted fixes, **proves recovery with an independent verifier**, and escalates to a human with a full incident report when it should not act alone.

This repository ships a complete, laptop-sized demo: a fake ticketing service (**TicketNest**) that is broken from the outside by a separate chaos tool, and the Nirvighnam agent that heals it. Everything runs with a single `docker compose up`.

---

## Why Nirvighnam

Most monitoring stops at the alert. Most "AI ops" demos hand an LLM a shell and hope. Nirvighnam takes a different position:

- **The LLM reasons; code decides.** Every action passes through a policy engine written in code, not in a prompt.
- **The agent cannot do what it isn't given.** It has a fixed toolset. No shell, no `docker exec`, no database writes.
- **"Fixed" is not the LLM's call.** A separate verifier decides whether the system actually recovered. If the agent's claim is wrong, the report is overridden.
- **Knowing when to stop is a feature.** Some faults need a human. The agent escalates instead of improvising.

## Architecture

```mermaid
flowchart LR
    J["Judge / Operator"] --> D["Control Room<br/>Dashboard :8501"]
    J --> C["Chaos Console :8200"]
    C -- "breaks from outside" --> S
    D <--> A["Agent API :8100"]

    subgraph A_["Agent"]
        direction TB
        A1["Canary monitor"] --> A2["Investigate (LLM)"]
        A2 --> A3["Policy gate"]
        A3 --> A4["Act (whitelisted tools)"]
        A4 --> A5["Independent verifier"]
        A5 --> A6["Incident report"]
    end

    A --- A_
    A_ -- "tools only" --> S

    subgraph S["TicketNest (system under test) :8000"]
        direction LR
        SH["shop"] --> Q[("Postgres + Redis queue")] --> W["worker"] --> P["provider (mock)"]
    end
```

## Recovery lifecycle

| Stage | What happens |
|---|---|
| **Observe** | A canary "robot customer" runs the real purchase journey continuously and collects logs, container state and deploy history. |
| **Detect** | The canary flags failures that health checks miss, such as a silent failure where `shop` is still `running` but tickets are not being issued. |
| **Diagnose** | The LLM investigates through read-only tools and correlates evidence to a probable root cause. |
| **Validate** | Each proposed action goes through the policy engine (`agent/policy.py`), which can allow, require approval, or deny. |
| **Remediate** | Approved actions run through whitelisted tools only (`agent/tools.py`). |
| **Verify** | `agent/verify.py` checks the outcome independently of the LLM. |
| **Report** | An incident report records evidence, actions, policy decisions and the final status. |

Final statuses are **recovered**, **partial** (service restored, a human still needed for some data) and **escalated** (agent correctly did nothing).

## Quick start

### Requirements

- Docker Desktop (on Windows, with the WSL2 backend) and `docker compose`
- A Gemini API key. A free one is available from [Google AI Studio](https://aistudio.google.com/apikey)
- No local Python or Node install needed; everything runs in containers

### Run

```bash
git clone https://github.com/korderushi07/Team_Nirvighnam.git
cd Team_Nirvighnam
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
# edit .env and set GEMINI_API_KEY
docker compose up --build
```

The first build takes 3 to 5 minutes. Stop with `Ctrl+C`, then `docker compose down`.

### Configuration (`.env`)

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY` | Required for the real agent. |
| `GEMINI_MODEL` | Defaults to `gemini-2.5-flash`. |
| `OLOSTEP_API_KEY` | Optional. Enables read-only lookup of public vendor documentation. |
| `LLM_PROVIDER=mock` | Rule-based test double for wiring tests only. It is not AI, so do not use it for demos. |
| `VERIFY_WINDOW_S` | Length of the verification window. Raise it (for example `60`) for stricter verification. |
| `SHOW_CHAOS=1` | Set on the dashboard to restore fault buttons there. |

Keep `.env` out of version control; it is already in `.gitignore`.

### Services

| URL | What it is |
|---|---|
| http://localhost:8501 | **Control Room dashboard**: observe incidents, approve or deny actions |
| http://localhost:8000 | TicketNest, the fake ticketing site (try booking yourself) |
| http://localhost:8100/docs | Agent API |
| http://localhost:8200 | **Chaos Console**: injects faults from outside the system |
| http://localhost:8200/docs | Chaos API |

The Control Room only observes and responds. Faults come from the separate Chaos Console (or by hand, for example `docker pause tn-provider`), so the agent never sees a "test mode" inside the target.

## First run walkthrough

1. On the dashboard, **Customer journey** shows OK (green) and all three containers are `running`.
2. Open the Chaos Console and press **poison_order**.
3. Within 15 to 30 seconds the journey turns **FAILING** while `shop` still shows `running`. This is the silent failure.
4. Watch the agent's reasoning stream in, then the fix, then the verifier's verdict, then the **Incident report**.
5. Press **Reset everything** to restore a clean state.

## Fault scenarios

| Fault | What really happens | What the agent should do | Final status |
|---|---|---|---|
| `poison_order` | A customer submits a bad seat label and the shop doesn't validate it. The worker crash-loops and the queue blocks. | Notice the same job failing repeatedly and move it to the dead-letter queue. A restart would not help. | **partial**: service restored, one customer needs an operator (database edit) |
| `provider_freeze` | The ticket provider is frozen (`docker pause`), so the worker times out. | Recognise the paused provider and unpause it. | **recovered** |
| `bad_deploy` | A release points the worker at the wrong provider URL. | Read logs and deploy history, then roll back the config. | **recovered** |
| `db_readonly` | The database becomes read-only. | Recognise that a DB admin is needed, touch nothing, and escalate. | **escalated** |

**Random fault (blind):** the Chaos Console can pick a fault without revealing its name. The agent has no per-fault code path; it works from evidence.

## Operating modes

Set from the top of the dashboard:

- **shadow**: the agent writes proposals only and changes nothing.
- **approval**: every change waits for your Approve or Deny click.
- **autonomous**: safe, reversible actions run on their own; risky ones still ask.

## How safety is enforced

- **Fixed toolset.** The agent only has the tools in `agent/tools.py`. There is no shell, no `docker exec` and no DB write.
- **Policy in code.** Every change is checked against the rules in `agent/policy.py` (R0 to R8). These are code, not prompt text.
- **Read-only database user.** The agent's Postgres role is read-only (`db/init.sql`), so even a bad write is rejected by the database itself.
- **Independent verification.** `agent/verify.py` declares recovery only if the robot customer passes continuously for the whole window, the queue is empty, there are no duplicate tickets and no stuck orders. An LLM saying "done" is not enough.
- **No faults inside the target.** Faults arrive from `chaos/`; there is no `if FAULT:` toggle in the shop or worker.
- **Secrets stay server-side.** The browser never receives API keys, and the dashboard has no Docker socket access.

## Optional: Olostep documentation lookup

When `OLOSTEP_API_KEY` is set, the agent can look up public vendor documentation during an investigation. It is read-only.

- Use generic documentation questions only. Never include project logs, code, customer data or secrets.
- After changing the key, run `docker compose up -d --force-recreate agent`.
- To try it on demand, open a project's **Activity log**, use **Olostep live lookup** and submit a public-docs question. The answer and source URLs appear below the form and in the activity stream.

## Project structure

```
agent/       main.py (entry) · loop.py (agent loop) · tools.py · policy.py · verify.py
             monitor.py (canary) · llm.py (Gemini adapter) · prompts.py
             incident.py (reports) · mock_llm.py (test double)
chaos/       faults.py (4 faults + reset) · app.py (API)
config/      versioned worker config + deploy history (rollbacks happen here)
dashboard/   Streamlit Control Room
db/          init.sql: schema and the agent's read-only role
provider/    mock ticket-delivery service
shop/        customer website + API (health check reports process state only;
             seat labels are deliberately not validated, a realistic bug)
state/       shared state
tests/       e2e_local.py developer test (no Docker needed)
worker/      queue consumer that issues tickets (strict ordering, crash-loops on bad data)
docker-compose.yml · .env.example
AUDIT.md · BACKEND_TODO.md · PRESENTATION_SCRIPT.md · PROJECT_CONTEXT.md
```

## Extending Nirvighnam

- **Add a fault:** add an entry to `FAULTS` in `chaos/faults.py` and a branch in `inject()`. The agent needs no changes.
- **Add a tool:** add a `TOOL_SPECS` entry and a `Toolbox` method in `agent/tools.py`, then add its rule in `agent/policy.py`.
- **Tighten verification:** set `VERIFY_WINDOW_S=60` in `.env`.

## Using Nirvighnam on an independent project

Besides TicketNest, Nirvighnam can monitor an independent project through a **local-only Docker connector**. The reference target is [ComplaintManagementSystem](https://github.com/NehalM04/ComplaintManagementSystem), an Express and SQLite app.

How it works: the Agent container uses the host Docker socket to find containers carrying the exact project and service labels. Gemini can inspect real status and log evidence and may request only `restart_service`. That request is gated by the project allowlist, the R0 to R8 policy engine, connector checks, and an independent HTTP, application and SQLite verifier.

This is not a remote-ready connector.

<details>
<summary><strong>Run both applications (PowerShell)</strong></summary>

1. Start Nirvighnam (set `GEMINI_API_KEY` in `.env` first):

   ```powershell
   if (-not (Test-Path .env)) { Copy-Item .env.example .env }
   docker compose up --build -d
   ```

   Dashboard: `http://localhost:8501`

2. Clone the target next to this repo and register it through the dashboard's **New project** flow. Copy the displayed `project_id`:

   ```powershell
   git clone https://github.com/NehalM04/ComplaintManagementSystem ..\ComplaintManagementSystem
   Set-Location ..\ComplaintManagementSystem
   if (-not (Test-Path .env)) { Copy-Item .env.example .env }
   ```

   Use the exact ID Nirvighnam issued (the default matches a fresh registration):

   ```powershell
   $env:NIRVIGHNAM_PROJECT_ID = 'complaintmanagementsystem'
   $env:CMS_PORT = '3000'
   docker compose -p cms-integration up --build -d
   ```

   Keep this PowerShell session for later Compose commands. The `cms-integration` project name keeps the SQLite volume stable.

3. On the project's setup page, complete repository verification, Docker connection, service discovery, the live health check and explicit service permissions. `/health` must report application and SQLite status `ok` before monitoring can be enabled.

Useful checks:

```powershell
docker compose -p cms-integration ps
Invoke-RestMethod http://localhost:3000/health
Invoke-RestMethod http://localhost:8100/projects
```

If a project page says `a valid project-scoped token is required`, this browser does not hold the project's token (tokens are kept per dashboard address, so `localhost:5173` and `localhost:8501` are separate). Paste it into **Restore access**, or rotate it (the old token stops working):

```powershell
docker exec tn-agent python project_token.py rotate <project_id>
```

</details>

<details>
<summary><strong>Demo: approved recovery of the CMS backend</strong></summary>

1. In project settings, allow only `backend`, enable `restart_service`, and choose **Approval** mode. Confirm the baseline passes.
2. In the same PowerShell session, stop the backend:

   ```powershell
   docker compose -p cms-integration stop backend
   ```

3. Open the CMS incident. Review the captured container status, the real Docker logs, Gemini's diagnosis and the `Gate APPROVE` policy event, then approve the `backend` restart.
4. The incident should become **recovered** only after container, HTTP, application and SQLite checks all pass. Confirm TicketNest is untouched:

   ```powershell
   docker compose -p cms-integration ps
   docker inspect tn-shop tn-worker tn-provider
   ```

5. Complaint data lives in the Compose volume and should survive the restart. Avoid `docker compose down -v` if you want to keep it.

</details>

## Troubleshooting

| Symptom | Fix |
|---|---|
| `env file .env not found` | Copy `.env.example` to `.env`. |
| Dashboard says "Cannot reach the agent API" | Run `docker compose logs agent`. Usually an API key or Docker socket issue. |
| Incident escalates immediately with "LLM error" | The key is wrong or empty, the free quota is exhausted (HTTP 429; the agent retries once after 20 s), or `GEMINI_MODEL` isn't available to your key. |
| Windows: "docker socket" error from agent or chaos | Enable the WSL2 backend, and in Docker Desktop go to Settings → Advanced and turn on "Allow the default Docker socket to be used". |
| Port already in use (8000, 8100, 8200, 8501) | Change the left-hand port number in `docker-compose.yml`. |
| `worker` shows `restarting` after `poison_order` | Expected. It is the crash loop the agent is meant to resolve. |
| Journey stays red after Reset | Wait 10 to 15 seconds while the worker restarts. |

## Developer test

On Linux with local Postgres and Redis:

```bash
pip install -r agent/requirements.txt
python tests/e2e_local.py
```

This runs every fault end to end against the mock LLM, without Docker.

## Current limitations and roadmap

Not built yet:

- **Baseline comparison:** a "raw LLM with a shell, no policy, no verification" bot run against the same faults, with numbers.
- **Remote connectors:** only the local Docker connector exists; remote Docker and Kubernetes are not implemented.
- **Formal policy solver:** policy is plain Python rules today (a Z3-based solver is planned).
- **Operator notifications:** reports and approvals live on the dashboard; Slack and email are not wired up.

## Contributing

1. Fork the repository.
2. Create a feature branch.
3. Make and test your change (`tests/e2e_local.py` covers every fault).
4. Open a pull request describing the change and your test results.

## License

No license file is present in the repository yet. Add one (for example MIT or Apache-2.0) before accepting outside contributions.

---

<p align="center">
<strong>NIRVIGHNAM</strong><br>
<em>Systems that don't just detect failure. They recover from it, and prove it.</em>
</p>
