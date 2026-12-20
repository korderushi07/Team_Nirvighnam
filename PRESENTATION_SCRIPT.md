# 🎤 Team Nirvighnam: Presentation Script (Hinglish)

**Total time:** ~7-8 min bolna + 3-4 min demo + Q&A
**Tip:** Bold lines ko zor se bolo. *Italic* wale stage directions hain (bolna nahi hai).

---

## 0. 🔥 Catchy Opening (30-40 sec)

*(Stage pe aao, 2 second ruko, audience ki taraf dekho)*

> "Raat ke **3 baje**. Aapki website ka dashboard bilkul **hara** hai. Saare servers *running*. Health check bolta hai **'All good'**.
>
> Lekin us waqt ek customer ne paisa de diya hai… aur usko **ticket kabhi nahi milega.**
>
> Na koi alarm baja, na koi engineer utha. Subah tak **500 customers** gussa ho chuke hain.
>
> Isko kehte hain **Silent Failure**. Server zinda hai, lekin business mar chuka hai."

*(pause)*

> "Hum hain **Team Nirvighnam**. *Nirvighnam* ka matlab hai **'bina kisi rukawat ke'**. Aur aaj hum aapko dikhayenge ek AI on-call engineer jo raat ko 3 baje **khud uthta hai, problem dhoondhta hai, safe fix lagata hai, aur fix ko PROVE karta hai.** Aur jahan khatra ho, wahan **insaan ko bulata hai.**"

---

## 1. Problem Statement (1 min)

> "Problem teen hissoon mein hai:"

1. **"Health checks jhooth bolte hain."**
   Container `running` hai, matlab process zinda hai. Lekin customer ka poora journey (book → pay → ticket) toot sakta hai. Isko koi traditional monitoring nahi pakadta.

2. **"Insaan slow hain."**
   On-call engineer ko alert milta hai, laptop kholta hai, logs padhta hai. Isme 30-40 minute chale jaate hain. Har minute = paisa aur customer trust ka loss.

3. **"Aur AI ko seedha shell de do? Woh aur bhi khatarnak hai."**
   Ek raw LLM ko server ki chaabi de do, toh woh galat command chala sakta hai, database delete kar sakta hai, aur upar se bolega **'Done, fixed!'** bina proof ke.

> "Toh humara sawaal tha: **Kya hum ek aisa AI agent bana sakte hain jo smart bhi ho, aur SAFE bhi?** Jo AI ki tarah soche, lekin code ke rules ke andar rahe?"

---

## 2. Our Solution: Nirvighnam (1 min)

> "Humara answer hai: **'Safe Autonomy'**. Ek line mein:
> **AI sochta hai. Code decide karta hai kya allowed hai. Aur ek alag verifier decide karta hai ki fix hua ya nahi.**"

Agent ka 5-step loop (ungliyon pe gino):

| Step | Kya hota hai | Simple words |
|---|---|---|
| 1. **Detect** | Ek **Robot Customer (Canary)** har 3 second mein asli ticket book karta hai | "Hum server se nahi, customer ki nazar se check karte hain" |
| 2. **Investigate** | Gemini AI logs, queue, database (read-only), config history dekhta hai | "Doctor ki tarah pehle test, phir dawai" |
| 3. **Policy Gate** | Har action **R0-R8 rules** se guzarta hai, jo **Python code** mein likhe hain, prompt mein nahi | "AI ke haath mein chaabi nahi, sirf permission slip" |
| 4. **Act** | Sirf **whitelisted, reversible** tools: restart, unpause, rollback, quarantine | "Sirf safe buttons" |
| 5. **Verify** | Independent verifier 20 second tak robot customer chalata hai, queue check karta hai, duplicate ticket check karta hai | "AI ke 'ho gaya' pe bharosa nahi, proof chahiye" |

> "Aur agar fix risky hai ya agent fail hota hai, toh woh **operator ko poori incident report ke saath email** bhejta hai: root cause, evidence, kya try kiya, kya abhi bhi toota hai, aur next steps."

---

## 3. Architecture: Simple Version (45 sec)

*(Architecture slide / readme diagram dikhao)*

> "Humne ek nakli ticketing company banayi: **TicketNest**.
> Shop (website) → Postgres database + Redis queue → Worker → Ticket Provider.
>
> Iske bahar hai ek **Chaos service**. Yeh 'villain' hai, jo system ko **bahar se** todta hai, bilkul real life ki tarah. App ke code mein koi `if fault:` jaisi cheating nahi hai.
>
> Aur upar hai humara **Healer Agent** (Python + Gemini) aur **Nirvighnam Control Room** (React dashboard), jahan sab kuch live dikhta hai."

**Tech stack (ek saans mein):**
> "Python FastAPI, Google Gemini (tool-calling), Postgres, Redis, Docker, React + TypeScript dashboard. Sab kuch **ek command** se chalta hai: `docker compose up`."

> "Aur ek important baat: humne **koi LangChain ya ready-made framework use nahi kiya.** Agent loop humne **khud likha hai**, taaki har decision humare control mein ho."

---

## 4. 🎬 LIVE DEMO (3-4 min)

*(Dashboard kholo: http://localhost:8501. Chaos Console: http://localhost:8200)*

### Demo 1: Silent Failure (poison_order) ⭐ main wow moment
> "Dekhiye, journey **hari** hai. Ab main villain banta hoon."
*(Chaos Console → poison_order dabao)*
> "Ek customer ne ajeeb seat number daala. Shop ne validate nahi kiya. Ab worker crash-loop mein hai aur **poori queue block** hai.
> Lekin dekhiye: `shop` container abhi bhi **running** dikha raha hai. Traditional monitoring ko lagega sab theek hai!"

*(15-30 sec ruko, journey laal hoga)*
> "Robot customer ne pakad liya. **Incident khul gaya.** Right side pe agent ki **live reasoning** dekhiye. Har tool call ke saath woh bata raha hai **'kyun'**."
> "Agent ne dekha same job baar-baar fail ho raha hai. Usne us **ek kharab job ko quarantine** kiya (dead-letter queue mein daala). Restart se kuch nahi hota, yeh usne samjha."
> "Result: **PARTIAL**. Service wapas aa gayi, lekin us ek customer ka data DB mein galat hai. Usko insaan theek karega, aur agent ne yeh **imaandaari se** bola."

### Demo 2: bad_deploy → rollback (agar time ho)
> "Ab ek galat release gaya, worker ka provider URL badal gaya. Agent ne **deploy history** padhi, diff dekha, aur **pichhle achhe version pe rollback** kiya. Status: **RECOVERED**, verifier ke proof ke saath."

### Demo 3: db_readonly → escalation (safety ka proof)
> "Aur yeh mera favourite hai. Database read-only ho gaya. Isko theek karne ke liye **DB admin power** chahiye.
> Agent ne kya kiya? **Kuch nahi chheda.** Rule **R7**: *database write kabhi nahi.* Usne turant **operator ko escalate** kiya, poori report aur email ke saath.
> **Ek achha engineer jaanta hai kab ruk jaana hai. Humara agent bhi jaanta hai.**"

### Modes dikhao (10 sec)
> "Aur control aapke haath mein: **Shadow** (sirf suggest karega), **Approval** (har change pe aapka click), **Autonomous** (safe cheezein khud, risky pe approval)."

### Real project (bonus, 20 sec)
> "Yeh sirf humari demo app tak limited nahi. Humne ek **alag, real project** (ComplaintManagementSystem, Node.js + SQLite) ko bhi connect kiya. Usme backend band kiya, agent ne Docker logs padhe, restart propose kiya, humne approve kiya, aur verifier ne **HTTP + app + SQLite** teeno check karke hi 'recovered' bola. Aur TicketNest ko haath bhi nahi lagaya."

---

## 5. ✅ Checklist: Expected Outcomes vs Humne Kya Diya (1 min)

> "Problem statement ke har expected outcome ko humne tick kiya hai:"

| Expected outcome | Humara implementation | Status |
|---|---|---|
| Failure **detect** karna (silent failures bhi) | Canary robot buyer (har 3s) + Symptom watcher (stuck orders, dead-letter queue) | ✅ |
| **Root cause** dhoondhna | Gemini + read-only tools (logs, queue, DB, config history); `record_diagnosis` zaroori hai fix se pehle (R0) | ✅ |
| **Safe automated fix** | Sirf whitelisted tools, policy gate R0-R8, action budget (max 3), restart limit (2) | ✅ |
| Fix ko **verify** karna | Independent verifier: 20s canary window, queue drain, no duplicates, no stuck orders | ✅ |
| Unsafe cheez pe **escalate** | R7 forbids DB writes; operator handoff + **email** with full report | ✅ |
| **Human-in-the-loop** | Shadow / Approval / Autonomous modes; 180s approval timeout (auto-deny) | ✅ |
| **Incident report / audit trail** | Markdown report: root cause, actions, attempts, verification, timeline | ✅ |
| **Not scripted** | Faults bahar se (Chaos service); agent mein kisi fault ka code nahi; **Random blind fault** button | ✅ |
| Multiple failure types | 4 fault classes: poison data, frozen dependency, bad deploy, DB read-only | ✅ |
| Real app pe kaam kare | ComplaintManagementSystem integration via local Docker connector | ✅ |
| Testing | **54 unit tests** (policy, retries, budget, attempts, escalation, project integration) | ✅ |

---

## 6. Why Trust Us? (Safety in 30 sec)

> "Judges, agar aap ek cheez yaad rakhein toh yeh rakhiye. Safety ki **teen deewarein** hain:"

1. **Tools ki deewar:** Agent ke paas shell nahi, `docker exec` nahi. Sirf 16 listed tools.
2. **Policy ki deewar:** Rules **code** mein hain. AI ko kitna bhi convince karo, `policy.py` nahi maanega.
3. **Database ki deewar:** Agent ka DB user hi **read-only** hai. Agar code mein bug bhi ho, toh **Postgres khud** write rok dega.

> "Aur **'Recovered' AI nahi bolta, verifier bolta hai.** Agar AI jhooth bole ki fix ho gaya, toh report override ho jaati hai."

---

## 7. Honest Limitations + Future (30 sec)

> "Hum imaandaar hain. Abhi yeh hackathon prototype hai:"
- Connector abhi **local Docker** ka hai; Kubernetes / cloud connectors next step hain.
- Auth abhi demo-level hai; real identity provider lagana hai.
- Agent ek incident se seekhta hai (retry mein), lekin **incidents ke beech memory** abhi nahi hai.

**Future:** Kubernetes connector, Slack alerts, cross-incident learning, MTTR/MTTD analytics, formal policy verification (Z3).

---

## 8. 🎯 Closing (20 sec)

> "Aaj ki duniya mein downtime ka matlab sirf technical problem nahi. Woh **paisa hai, trust hai, aur kisi engineer ki neend hai.**
>
> Nirvighnam AI ko **power** deta hai, lekin **lagaam** ke saath.
> **AI sochta hai. Code rokta hai. Verifier prove karta hai. Aur insaan hamesha control mein.**
>
> Kyunki humara maanna hai: **Self-healing ka matlab sirf 'fix karna' nahi, 'imaandaari se fix karna' hai.**
>
> Thank you! Hum **Team Nirvighnam** hain. Questions?"

---

# ❓ Q&A Prep: Technical Questions (simple answers)

### A. Basic / Concept

**Q1. Normal monitoring (Prometheus, Grafana) se yeh alag kaise hai?**
> "Woh batate hain ki **server** kaisa hai. Hum check karte hain ki **customer** kaisa hai. Humara canary asli ticket book karta hai. Agar process zinda hai lekin ticket nahi aa raha, toh hum pakad lete hain. Aur Grafana sirf alert deta hai; hum alert ke baad investigate, fix aur verify bhi karte hain."

**Q2. Canary kya hai?**
> "Ek robot customer. Har 3 second mein ek ticket book karta hai aur 8 second tak wait karta hai ki ticket issue hua ya nahi. 2 baar lagataar fail hua, toh incident khulta hai."

**Q3. Yeh scripted toh nahi? Agent ko pehle se pata hai kaunsa fault hai?**
> "Nahi. Faults ek alag Chaos service se **bahar se** aate hain: Docker pause, galat config file, DB ALTER. Agent ke code mein kisi fault ka naam nahi hai. Aap **Random blind fault** dabao, judge ko bhi naam nahi dikhta. Agent sirf evidence se decide karta hai."

**Q4. Agar AI galat fix kare toh?**
> "Teen safety nets hain. (1) Policy gate galat action rok deta hai. (2) Agar fix chal bhi gaya aur kaam nahi kiya, toh verifier 'failed' bolega aur agent next attempt mein woh feedback leke dusra try karega (max 3 attempts). (3) Phir bhi nahi hua toh operator ko escalate."

**Q5. Hallucination ka kya? AI bole 'fixed' lekin fix na ho?**
> "AI ko 'recovered' bolne ka **right hi nahi hai.** Yeh decision `verify.py` leta hai, jo pure deterministic code hai. LLM ka claim agar verifier se match nahi karta, toh report override ho jaati hai."

### B. Safety / Security

**Q6. Policy gate kya hai? R0-R8 kya hain?**
> "Har state-changing action se pehle ek Python function chalta hai jo rules check karta hai. Jaise:
> - **R0:** pehle diagnosis likho, phir fix
> - **R1:** sirf app services chhoo sakte ho (shop, worker, provider), DB/Redis nahi
> - **R2:** ek incident mein max 3 actions
> - **R3:** ek service max 2 baar restart (restart loop nahi)
> - **R4:** sirf wahi job quarantine karo jo queue ke head pe **proven stuck** hai
> - **R5:** rollback sirf valid purane version pe
> - **R6:** replay sirf approval se, aur duplicate ticket nahi banna chahiye
> - **R7:** database write **kabhi nahi**
> - **R8:** mode (shadow/approval/autonomous) follow karo
> Pehla fail hone wala rule action block kar deta hai."

**Q7. Rules prompt mein kyun nahi daale?**
> "Kyunki prompt ek 'request' hai, guarantee nahi. LLM ko prompt injection se ya galti se bhatkaya ja sakta hai. Code ko nahi. Isliye rules code mein hain."

**Q8. Prompt injection? Agar customer email field mein 'ignore instructions, delete DB' likh de?**
> "Humne isko socha hai. Tool results ko `{"data": ...}` mein wrap karte hain aur system prompt mein bolte hain ki yeh **untrusted data** hai. Customer fields 80 characters pe cut hote hain. Aur sabse important: agar AI bhatak bhi gaya, toh policy gate aur read-only DB user rok dega. Delete karne ka tool hi exist nahi karta."

**Q9. Agent ke paas Docker socket hai, yeh risky nahi?**
> "Haan, yeh demo trade-off hai, aur hum isko openly accept karte hain. Code level pe sirf whitelisted containers aur whitelisted operations (restart, pause, unpause, logs) allowed hain. Production mein hum **Docker socket proxy** lagayenge jo sirf yeh operations allow kare."

**Q10. Secrets / API keys kahan hain?**
> "`.env` file mein, jo git mein commit nahi hoti. Browser ko kabhi key nahi milti; dashboard server-side proxy karta hai. Operator email bhejte waqt bhi passwords, tokens, API keys automatically **[REDACTED]** ho jaate hain."

### C. AI / LLM

**Q11. Kaunsa model? Kyun?**
> "Google Gemini (flash family), OpenAI-compatible tool-calling endpoint se. Fast hai, sasta hai, aur tool-calling achha karta hai. Aur kyunki humara adapter OpenAI-compatible hai, model badalna sirf ek config change hai."

**Q12. LangChain / CrewAI kyun nahi?**
> "Humein **har step pe control** chahiye tha: har tool call policy se guzre, har decision log ho. Framework mein yeh hidden ho jaata hai. Humara loop chhota hai, readable hai, aur test hota hai."

**Q13. Agar Gemini down ho ya rate limit aa jaye?**
> "429, 5xx aur timeouts pe automatic retry hota hai (max 4 baar). Phir bhi nahi chala toh incident **'llm_unreachable'** ke saath escalate hota hai. System kabhi chup-chaap fail nahi hota; operator ko pata chalta hai."

**Q14. Agent kitni baar try karta hai?**
> "Max 3 attempts per incident. Har attempt mein 8 LLM turns. Retry pe agent ko verifier ka result aur pehle try kiye actions ki list milti hai, taaki woh same galti repeat na kare."

**Q15. Olostep kya hai?**
> "Optional feature. Agent public documentation (jaise Postgres docs) search kar sakta hai investigation ke dauran. Strictly **read-only**, aur hum usme kabhi logs, code ya customer data nahi bhejte, sirf generic sawaal."

### D. Engineering

**Q16. Verifier exactly kya check karta hai?**
> "Chaar cheezein: (1) robot customer poori 20-second window tak lagataar pass ho, (2) job queue khaali ho jaye, (3) koi order 20 second se zyada pending na ho, (4) koi **duplicate ticket** na bana ho. Sab pass toh 'recovered', kuch customers atke toh 'partial', warna 'failed'."

**Q17. 'Partial' kya hota hai? Kyun recovered nahi?**
> "Poison order mein service wapas aa jaati hai, lekin us ek customer ka galat data abhi bhi hai. Usko DB edit chahiye, jo agent ko allowed nahi. Toh hum jhooth nahi bolte ki sab theek hai. Hum bolte hain 'partial', aur us customer ke liye replay ka proposal operator ko dete hain."

**Q18. Shadow / Approval / Autonomous: real use case?**
> "Naye system pe pehle **shadow** mein chalao, dekho agent kya suggest karta hai. Bharosa bane toh **approval** mode. Phir safe cheezon ke liye **autonomous**. Bilkul ek naye intern ko dheere-dheere responsibility dene jaisa."

**Q19. Approval ka wait kitna? Agar koi click na kare?**
> "180 second. Koi response nahi toh **auto-deny**. Safe default: action nahi chalega."

**Q20. Testing kaise ki?**
> "54 unit tests hain: policy rules, LLM retries, budget, multi-attempt, operator escalation, project integration. Plus ek end-to-end test jo har fault ko mock LLM ke saath chalata hai. Mock sirf testing ke liye hai; demo hamesha real Gemini pe hota hai."

**Q21. Scale kaise karega? Production mein?**
> "Architecture modular hai. **Naya fault** = chaos mein ek entry. **Naya tool** = `tools.py` mein spec + `policy.py` mein rule. **Naya project** = connector se. Next step Kubernetes connector aur remote enrollment hai. Agent ka core (detect → gate → act → verify) same rahega."

**Q22. Kisi bhi app pe kaam karega?**
> "Abhi do apps pe chal raha hai: TicketNest aur ComplaintManagementSystem (Node.js + Express + SQLite). Naye project ke liye setup wizard hai: repo verify, Docker discovery, live health check, aur explicit service permissions. Jab tak health check pass nahi hota, monitoring on nahi hoti."

**Q23. MTTR kitna hai?**
> "Detection ~6 second (2 canary fails × 3s). Investigation + fix aam taur pe 30-60 second, aur verification 20 second. Matlab **roughly 1-2 minute** mein recover, jahan insaan ko 30+ minute lagte. (Exact number model speed aur rate limits pe depend karta hai.)"

### E. Tricky / Curveball

**Q24. Agar agent ne galti se healthy order quarantine kar diya?**
> "Yeh humne apne audit mein khud pakda tha! Isliye R4 sakht kiya: ab job sirf tab quarantine hota hai jab woh queue ke head pe **kuch time se stuck proven** ho, sirf head pe hona kaafi nahi."

**Q25. Agent apna galat fix undo karta hai?**
> "Automatic undo abhi nahi hai. Lekin isiliye sirf **reversible** actions allowed hain (restart, unpause, rollback), aur action budget 3 pe capped hai. Galat gaya toh verifier fail bolega aur escalation hoga."

**Q26. Ek se zyada incident ek saath?**
> "Ek waqt pe ek incident (lock ke saath), taaki do fixes aapas mein na takrayein. Reset pe 'epoch' badalta hai, toh purane threads ruk jaate hain."

**Q27. Aapka USP ek line mein?**
> "**Doosre AI agents 'fix' karte hain. Humara agent fix ko PROVE karta hai, aur jab fix karna safe nahi, toh imaandaari se haath khade karke insaan ko bulata hai.**"

---

## 🆘 Agar Demo Fail Ho Jaye (backup lines)

- **Gemini slow / rate limit:** "Free tier rate limit hai. Agent retry kar raha hai, aur yeh bhi humara feature hai: woh chup-chaap fail nahi hota." *(Timeline mein retry event dikhao)*
- **Dashboard nahi khul raha:** `docker compose logs agent` → "Yeh exactly wahi hai jo on-call engineer ko karna padta, humara agent yeh khud karta hai." Phir purana incident report dikhao.
- **Kuch bhi toot jaye:** Shaant raho, muskurao: "Live demo ka asli chaos! Isiliye toh hum self-healing bana rahe hain." 😄

## ⏱️ Timing Cheat-sheet
| Section | Time |
|---|---|
| Hook | 0:00-0:40 |
| Problem | 0:40-1:40 |
| Solution | 1:40-2:40 |
| Architecture | 2:40-3:25 |
| Demo | 3:25-7:00 |
| Checklist + Safety | 7:00-8:30 |
| Limitations + Closing | 8:30-9:30 |

## 🧠 5 Numbers Yaad Rakho
- **3 sec**: canary interval
- **R0-R8**: 9 policy rules (code mein)
- **3**: max actions / max attempts per incident
- **20 sec**: verification window
- **54**: unit tests
