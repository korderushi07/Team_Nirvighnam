# Backend TODO

ComplaintManagementSystem project registration, local Docker discovery,
project-scoped monitoring, persisted project incidents, and policy-gated
`restart_service` recovery are implemented. The current connector is explicitly
local-only; these capabilities are not presented as remote-ready.

## Project and connector management

- Add authenticated project rename, update, archive, and delete operations.
- Implement remote connector enrollment/authentication and lifecycle management.
- Add deployment-specific connectors beyond local Docker Compose.
- Expand the supported generic health profiles beyond Node.js/Express/SQLite.
- Add a real source checkout/build/deploy flow; public GitHub metadata
  verification does not prove which code is running.
- Add multiple environments per project and persist environment selection.

## Integrations and notifications

- Persist and rotate integration credentials using a production secrets store.
- Add connection checks for cloud, monitoring, communication, and AI providers.
- Send operator notifications through Slack/email or another configured channel.

## Historical data and analytics

- Persist the legacy TicketNest Agent's incidents and event history across
  Agent restarts.
- Provide verified cross-project MTTD, MTTR, success rate, and intervention
  metrics.
- Define retention and export policies for project health histories and logs.

## Developer APIs

- Create and revoke workspace API keys.
- Configure webhooks, event subscriptions, delivery history, and retries.

## Users and workspace settings

- Replace demo authentication with a real identity provider.
- Manage users, roles, workspace membership, and security settings.
- Persist general settings, notification preferences, and audit history.

## Agent configuration

- Persist and expose project-level approval timeout, attempt limits, and model
  configuration.
- Return durable policy configuration and policy-change history.
- Add policy review and audit records for project permission changes.
