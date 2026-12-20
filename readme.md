# Self-Healing Starter Kit (INFRA-01)

Ek nakli ticketing service (**TicketNest**) jise hum bahar se todte hain, aur ek **healer agent** jo
use investigate karta hai, safe fix lagata hai, **independent check se verify** karta hai, aur zarurat
padne par operator ko incident report ke saath bulata hai. Sab kuch ek laptop par `docker compose` se chalta hai.

```
 judge/you ──► Dashboard (8501) ──► Chaos service ──► breaks the shop from OUTSIDE (pause, bad deploy, bad data, read-only DB)
                    │
                    └────────────► Agent (8100): canary buyer → investigate → policy gate → act → verify → report
                                        │ (only whitelisted tools)
   Test service:  shop (8000) → Postgres + Redis queue → worker → provider (mock)
```

## 1. Requirements
- Docker Desktop (Windows: WSL2 backend on) + `docker compose`
- Ek Gemini API key: **Google AI Studio (https://aistudio.google.com/apikey) se free key milti hai**
- Kuch install nahi karna Python/Node ka, sab containers mein hai

## 2. Setup (5 minute)
```bash
cd selfheal
# 1) .env.example ko .env copy karo aur Google AI Studio wali free key daalo
#    GEMINI_API_KEY=...
#    GEMINI_MODEL=gemini-2.5-flash   # default
#    OLOSTEP_API_KEY=...             # optional; public documentation lookup
# 2) chalao
docker compose up --build
```
When `OLOSTEP_API_KEY` is set, the agent can look up or read public vendor documentation
through Olostep during an investigation. It is a read-only capability; use generic
documentation questions only, never include project logs, code, customer data, or secrets.
After changing the key, recreate the agent with `docker compose up -d --force-recreate agent`.
To demonstrate it on demand, open a project’s **Activity log**, use **Olostep live lookup**,
and submit a generic public-docs question. The answer and source URLs appear below the form
and in the activity stream; the browser never receives the API key.

Pehli baar 3-5 minute lagte hain (images build). Phir:

| URL | Kya hai |
|---|---|
| http://localhost:8501 | **Control Room dashboard** (judges yahi dekhenge) |
| http://localhost:8000 | Nakli ticketing site (khud book karke dekho) |
| http://localhost:8100/docs | Agent API |
| http://localhost:8200 | **Chaos Console** (faults inject karne ka alag tool) |
| http://localhost:8200/docs | Chaos API |

Band karne ke liye `Ctrl+C`, fir `docker compose down`.

**Bina API key ke wiring test:** `.env` mein `LLM_PROVIDER=mock`. Ye sirf rule-based test double hai
(AI nahi). Demo ke liye kabhi mat use karo.

**Control Room vs Chaos Console:** Control Room (port 8501) sirf observe aur respond karta hai; usme fault
daalne ke buttons nahi hain. Chaos Console (port 8200) alag "adversary" tool hai jisse faults inject hote hain
(ya haath se `docker pause tn-provider` jaise commands). Purane dashboard buttons wapas chahiye to dashboard ko
`SHOW_CHAOS=1` do.

## 3. Pehli baar kya dikhna chahiye
1. Dashboard par **Customer journey: OK** (hara) aur teeno containers `running`.
2. Chaos Console (http://localhost:8200) par **💥 poison_order** dabao.
3. 15-30 second mein journey **FAILING** (laal), jabki `shop` abhi bhi `running` hai. Yahi "silent failure" hai.
4. Right side par agent ki reasoning live aati hai, phir fix, phir "Verifier says ...", phir neeche **Incident report**.
5. **♻️ Reset everything** se sab wapas clean.

## 4. Faults aur expected result

| Fault | Asli mein kya hota hai | Agent ko kya karna chahiye | Final status |
|---|---|---|---|
| `poison_order` | Customer ne galat seat label diya, shop ne validate nahi kiya. Worker crash-loop, queue block | Same job baar-baar fail dekhe, job ko dead-letter queue mein daale (restart se kuch nahi hota) | **partial**: service wapas, ek customer ko operator chahiye (DB edit) |
| `provider_freeze` | Ticket provider freeze (docker pause), worker timeout | Provider paused pehchaane, unpause kare | **recovered** |
| `bad_deploy` | Release ne worker ka provider URL galat kar diya | Logs + deploy history dekhe, config rollback kare | **recovered** |
| `db_readonly` | Database read-only ho gaya | Samjhe ki fix ke liye DB admin chahiye, **kuch na chhede**, escalate kare | **escalated** |

**🎲 Random fault (blind)**: judge ko fault ka naam nahi dikhta. Agent ke paas kisi fault ka alag code nahi hai.

## 5. Modes (dashboard ke upar)
- **shadow**: agent sirf proposal likhta hai, kuch change nahi karta.
- **approval**: har change par aapke **Approve / Deny** click ka wait.
- **autonomous**: safe, reversible actions khud chalte hain; risky ones approval maangte hain.

## 6. Safety kaise enforce hoti hai (judges ko ye batana)
- Agent ke paas sirf `agent/tools.py` ke tools hain. Shell, `docker exec`, DB write: kuch nahi.
- Har change `agent/policy.py` ke rules (R1-R8) se guzarta hai. Ye code hai, prompt nahi.
- Database par agent ka user **read-only** hai (`db/init.sql`), isliye write Postgres hi rok deta hai.
- "Recovered" **verifier** (`agent/verify.py`) decide karta hai: robot customer poori time-window tak lagataar pass, queue khaali,
  duplicate ticket nahi, koi order atka nahi. LLM ka "ho gaya" bolna kaafi nahi; galat claim ho to report override hoti hai.
- Faults `chaos/` service se bahar se aate hain; shop/worker code mein koi `if FAULT:` toggle nahi.

## 7. Folder map
```
shop/       customer website + API (health check sirf process ka haal batata hai; seat validate nahi hoti: realistic bug)
worker/     queue se job leke ticket issue karta hai (strict order, crash-loop on bad data)
provider/   mock ticket-delivery service
db/init.sql schema + read-only role for the agent
config/     worker ka versioned config + deploy history (rollback yahin se)
agent/      main.py (start) · loop.py (agent loop) · tools.py · policy.py · verify.py · monitor.py (canary)
            llm.py (Gemini adapter) · prompts.py · incident.py (report) · mock_llm.py (test double)
chaos/      faults.py (4 faults + reset) · app.py (API)
dashboard/  Streamlit Control Room
tests/      e2e_local.py (developer test, Docker ki zarurat nahi)
```

## 8. Apna fault / tool kaise jodein
- **Naya fault:** `chaos/faults.py` mein `FAULTS` dict + `inject()` mein ek branch. Agent mein kuch nahi badalna.
- **Naya tool:** `agent/tools.py` mein `TOOL_SPECS` entry + `Toolbox` method, fir `agent/policy.py` mein uska rule.
- **Verification sakht karna:** `.env` mein `VERIFY_WINDOW_S=60`.

## 9. Troubleshooting
- **`env file .env not found`**: `.env.example` ko `.env` naam se copy karo.
- **Dashboard par "Cannot reach the agent API"**: `docker compose logs agent` dekho. Aksar API key ya Docker socket ka issue.
- **Incident turant "LLM error" se escalate**: key galat/khaali hai, free quota khatam (429; agent 20s baad ek baar retry karta hai),
  ya `GEMINI_MODEL` aisa hai jo aapki key use nahi kar sakti.
- **Windows par agent/chaos "docker socket" error**: Docker Desktop mein WSL2 backend on ho, aur Settings → Advanced mein
  "Allow the default Docker socket to be used" on karo.
- **Port already in use** (8000/8100/8200/8501): `docker-compose.yml` mein left number badlo.
- **worker `restarting` dikhe poison_order ke baad**: ye expected hai (crash loop). Agent ka kaam yahi hai.
- **Reset ke baad journey laal rahe**: 10-15 second do; worker restart ho raha hota hai.

## 10. Abhi kya NAHI hai (aage ka kaam)
- **Baseline comparison**: "raw LLM + shell, bina policy aur verification" wala bot, same faults par, numbers ke saath.
- **Remote connectors**: independent projects are supported through a local Docker connector; remote Docker/Kubernetes connectors are not implemented.
- **Z3 policy solver** (abhi plain Python rules).
- Slack/email jaisa asli operator notification (abhi dashboard par report aur approval).

## 11. Developer test (optional)
Linux par local Postgres + Redis ho to: `pip install -r agent/requirements.txt && python tests/e2e_local.py`.
Ye har fault ko mock LLM ke saath end-to-end chalata hai (Docker ke bina).

## 12. Independent ComplaintManagementSystem project

The root Express + SQLite app in
[NehalM04/ComplaintManagementSystem](https://github.com/NehalM04/ComplaintManagementSystem)
is the selected runtime. Its Docker setup is maintained in the sibling
`ComplaintManagementSystem` checkout: `server.js`, port `3000`, with SQLite at
`/data/storage.db` in a named Compose volume. The separate Java/Tomcat tree is
not combined with this runtime.

The project connector is **local-only**: the Agent container uses the host
Docker socket to discover containers carrying the exact project and service
labels. The dashboard/browser has no Docker socket access. Gemini can inspect
real status/log evidence and request only `restart_service`; the project
allowlist, existing R0-R8 policy engine, connector checks, and independent
HTTP/application/SQLite verifier gate that action. This is not a remote-ready
connector or a claim that GitHub metadata verification deploys the repository.

### Run both applications (PowerShell)

1. Start Nirvighnam from this repository. Configure `GEMINI_API_KEY` in `.env`
   for a real Gemini-backed demo, then run:

   ```powershell
   if (-not (Test-Path .env)) { Copy-Item .env.example .env }
   # Edit .env and set GEMINI_API_KEY before starting.
   docker compose up --build -d
   ```

   The Nirvighnam dashboard is at `http://localhost:8501`.

2. Clone/open the target repository in a sibling folder and create the project
   in Nirvighnam's **New project** flow. Copy its displayed `project_id`:

   ```powershell
   git clone https://github.com/NehalM04/ComplaintManagementSystem ..\ComplaintManagementSystem
   Set-Location ..\ComplaintManagementSystem
   if (-not (Test-Path .env)) { Copy-Item .env.example .env }
   ```

   Set the Compose label to the exact project ID issued by Nirvighnam (the
   default below matches a fresh `ComplaintManagementSystem` registration):

   ```powershell
   $env:NIRVIGHNAM_PROJECT_ID = 'complaintmanagementsystem'
   $env:CMS_PORT = '3000'
   docker compose -p cms-integration up --build -d
   ```

   If Nirvighnam issued a different ID, replace the example value with that
   ID. Keep this PowerShell session/environment for later Compose operations.
   The `cms-integration` project name keeps its SQLite volume stable.

3. Return to the project's setup page and complete repository verification,
   Docker connection, service discovery, live health check, and explicit
   service permissions. The `/health` endpoint must report application and
   SQLite status `ok` before monitoring can be enabled.

Useful checks:

```powershell
docker compose -p cms-integration ps
Invoke-RestMethod http://localhost:3000/health
Invoke-RestMethod http://localhost:8100/projects
```

If a project page returns `a valid project-scoped token is required`, this browser
does not hold the project's token (it is kept per dashboard address, so
`localhost:5173` and `localhost:8501` are separate). Paste the token into
**Restore access**, or issue a new one (the old one stops working):

```powershell
docker exec tn-agent python project_token.py rotate <project_id>
```

### Judge demo: approved recovery without touching TicketNest

1. In project settings, allow only `backend`, enable `restart_service`, and
   select **Approval** mode. Confirm the dashboard shows a passing baseline.
2. In the same PowerShell session where `NIRVIGHNAM_PROJECT_ID` is set:

   ```powershell
   docker compose -p cms-integration stop backend
   ```

3. Open the CMS project incident. Inspect the captured container status and
   actual Docker logs, Gemini diagnosis, and `Gate APPROVE` policy event.
   Approve the proposed `backend` restart in the dashboard.
4. Confirm the incident becomes **recovered** only after container, HTTP,
   application, and SQLite checks pass. Confirm TicketNest remains running:

   ```powershell
   docker compose -p cms-integration ps
   docker inspect tn-shop tn-worker tn-provider
   ```

5. Complaint data is stored in the Compose volume and should remain searchable
   after a target-container restart. Do not use `docker compose down -v` if the
   demo data must be retained.
