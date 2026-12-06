# Integration Documents

This folder holds the operational records for external services that BOUXRE uses. It does not hold application code. It does not hold task reports; those go in `docs/reports/`.

Read the document that matches your task before you change configuration, credentials, or deployment steps. Each document states its evidence basis. Treat code and verified platform output as authoritative over these documents when the two disagree.

## Documents

| Document | Purpose | Status |
| :--- | :--- | :--- |
| [`cloudzyro-deployment.md`](./cloudzyro-deployment.md) | Operational reference for the persistent Bun backend on Cloudzyro. This service hosts Bolu, the AI assistant. It covers configuration, packaging, deployment, environment variables, CORS, Vercel routing, verification, and troubleshooting. | Current. Authoritative for the backend service. |
| [`persistent-bun-vps-deployment.md`](./persistent-bun-vps-deployment.md) | Platform-agnostic strategy for deploying a persistent Bun backend on an auto-detecting PaaS or VPS. It explains the buildpack failure mode, the sanitized archive, and the Docker alternative. | Current. Generic. |
| [`Architect.md`](./Architect.md) | Role definition for architect agents: authority, evidence labels, and review behaviour. | Reference. |
| [`GEMINI.md`](./GEMINI.md) | Playbook for agent architecture: loops, graphs, memory, tools, guardrails, and evaluations. | Reference. Model name is a placeholder. |
| [`polyfork-integration-guide.md`](./polyfork-integration-guide.md) | Polyfork 3D asset catalog API, parametric modules, and MCP server integration. | Current. |
| [`aws-agent-toolkit-setup.md`](./aws-agent-toolkit-setup.md) | Setup record for the AWS CLI and the AWS Agent Toolkit on the Windows development host. Includes exact versions and paths. | Historical record, dated 2026-11-18. |
| [`telegram-evidence-vault-setup.md`](./telegram-evidence-vault-setup.md) | Outline for a Telegram evidence vault: bot creation, group topics, and environment configuration. | Outline only. Not a complete procedure. |
| [`telegram-setup-guide.md`](./telegram-setup-guide.md) | Draft notes on Telegram group naming and attachment metadata. | Draft. Replace or merge before use. |

## Conventions

- Write all documents in ASD-STE100 Simplified Technical English. Use short sentences and active voice. See [Reporting and Documentation](../../.claude/agent-instructions/documentation.md).
- Label each claim as `OBSERVATION`, `REFERENCE`, or `UNKNOWN` when the document records deployment facts.
- Cross-reference a related document. Do not copy its content. Duplicate documentation is a defect.
- Keep identifiers exactly as the platform reports them. Change an identifier only together with the deployed resource.
