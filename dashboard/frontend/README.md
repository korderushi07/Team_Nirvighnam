# Self-Healing Dashboard

React + TypeScript + Vite frontend for the Self-Healing Control Room.

## Development

```powershell
npm install
npm run dev
```

The Vite server runs at `http://localhost:5173`. It proxies:

- `/api/agent` → `http://localhost:8100`
- `/api/chaos` → `http://localhost:8200`

The frontend auto-connects to those same-origin proxy paths on the dashboard
routes. The existing live Overview, Observability, Incidents, and Incident
Detail pages remain available alongside the uploaded Faultline UI.

## Routes

- `/` — Faultline marketing page
- `/app` — live Faultline Control Room
- `/app/chaos` — live Chaos Console
- `/app/connections` — connection manager
- `/overview` — live Self-Healing overview
- `/observability` — live observability page
- `/incidents` — live incident list
- `/incidents/:id` — live incident detail

The Faultline sidebar links to the live incident pages, while the existing
dashboard shell links back to the Faultline dashboard and management pages.

## Validation

```powershell
npm run format:check
npm run lint
npm run build
```

The production Docker dashboard build runs `npm run build` and serves the
generated `dist` directory through `dashboard/server.py`.
