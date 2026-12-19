# Backend TODO

The Phase 1 React UI intentionally does not invent backend endpoints. The
following capabilities are represented by clearly marked placeholders until
the Agent API exposes them.

## Project and environment management

- Create, list, update, and archive projects.
- Connect repositories and project-level source-control metadata.
- Create and select production, staging, and development environments.
- Associate a project/environment with the Agent API target.
- Store project-level service relationships and health configuration.

## Integrations

- Persist integration configuration and credentials.
- Perform connection checks for infrastructure, cloud, database, monitoring,
  source-control, communication, and AI providers.
- Report connection status and last checked time.

## Historical data

- Persist incidents beyond the current Agent process.
- Persist incident reports, attempts, handoffs, and event history.
- Provide historical healing outcomes for healing-history and analytics.
- Provide verified MTTD, MTTR, success rate, frequency, and intervention
  metrics.

## Developer APIs

- Create and revoke API keys.
- Configure webhook endpoints and event subscriptions.
- Return webhook delivery history and retry status.

## User and notification settings

- Replace the dummy authentication provider with real authentication.
- Manage users, roles, workspace membership, and security settings.
- Persist general settings, notification channels, and notification preferences.
- Return audit history for configuration and approval changes.

## Agent configuration

- Persist mode, approval timeout, attempt limit, and model configuration.
- Return a durable policy configuration and policy-change history.
- Expose the current project/environment assignment for the Agent.
