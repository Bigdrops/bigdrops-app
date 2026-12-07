# Bolu Auto-Discover Model on Save

This report was written by OpenAI Codex on 2026-12-06 via Codex desktop.

## Objective and Scope

Auto-discover and verify a model when an administrator creates a provider connection with an empty model field. Save only after the provider returns a model and its test call succeeds.

This change is limited to provider connection creation. It does not change Gate 1, Gate 2, approval tokens, document save logic, existing connections, encryption keys, or database schema.

## Repository State

- **HEAD:** `8513959937ab894aa37906380919451c001d7763`.
- **Initial status:** `api/bolu-provider-config.ts` and `src/tests/ai-assistant/server.test.ts` were already modified before this task. Other pre-existing paths were `src/lib/errorRegistry.ts`, `src/pages/settings/SystemLogsSettingsSection.tsx`, `.perch/mcp.json.bak`, `.sidebar-lab-harness/cache/`, `.sidebar-lab-harness/shots/`, `docs/reports/bolu-provider/`, and `src/pages/settings/SystemLogEntryCard.tsx`.
- The provider API and test file already contained earlier discovery work. This task added changes to those files without replacing that work.
- A later status check showed `src/pages/settings/SystemLogFilters.tsx` as an additional untracked path. It was not present in the initial status and is not attributed to this task.
- Git was used only for `git rev-parse HEAD` and `git status --short`, as required.

## Existing Validation and Discovery

Before the change, `handleCreate` in `api/bolu-provider-config.ts` selected a catalogue default or sanitized model and returned `A model identifier is required.` if neither was available. `ConnectionDialog.handleSave` in `src/pages/settings/bolu-provider/ConnectionDialog.tsx` also stopped before the API call whenever `effectiveModel` was empty.

`discoverAdapterModels` in `src/lib/ai-assistant/provider-adapters.ts` requests `/models` using the base URL, authentication scheme, and API key. It does not use the model field. Its response includes provider error details in diagnostics.

## Changes Made

- `api/bolu-provider-config.ts`: When a new create request has an empty model, `handleCreate` now calls model discovery, selects a model, and calls `testAdapterConnection` with that model before any connection creation or audit write.
- Selection rule: use the provider catalogue's `defaultModel` when present. Otherwise use the first model returned by `discoverAdapterModels`. A valid model entered by the user continues to take precedence and follows the existing save path.
- A discovery failure, empty model list without a catalogue default, or failed model test returns an error and does not call `createConnection`. Provider diagnostic text is included in the response.
- On success, the API response states which model it selected automatically. `ConnectionDialog.handleSave` now allows an empty model only for a new connection and displays the API success message. Editing a connection still requires a model.
- Added dependency overrides to `handleCreate` so tests can call the real save handler while using mocked provider responses and in-memory save stubs. No database write is used by these tests.

Files changed for this task:

- `api/bolu-provider-config.ts`
- `src/pages/settings/bolu-provider/ConnectionDialog.tsx`
- `src/tests/ai-assistant/server.test.ts`
- `docs/reports/bolu-provider/2026-12-06-auto-discover-model-on-save.md`

## Tests and Verification

- `bun run audit:load` — exit code 0. The audit completed and reported repository-wide load findings, including oversized files, broad selects, component fetches, and high limits.
- `bun run typecheck` — exit code 0.
- `bun test src/tests/ai-assistant/server.test.ts` — exit code 0; 21 passed, 2 skipped, 0 failed.
- The new success test calls the real `handleCreate` with a mocked model-list response and a mocked successful provider test. It asserts the first discovered model is tested and passed to the save stub.
- The new failure test returns a mocked provider error from the test call. It asserts the real handler returns that message and does not call the save stub.
- The two skipped tests are the existing Windows file-symlink tests. No API keys or encryption values were printed or changed. No database writes, migrations, production requests, deployment, or `bun run build` occurred.

## Deployment and Limitations

A Cloudzyro backend redeploy is required because the server handler in `api/bolu-provider-config.ts` changed. No deployment was performed.

The provider responses in tests are mocked. This verifies the create flow and error handling, not compatibility with a live provider.

## Status

**Completed** — empty-model connection creation now discovers and tests a model before saving. Focused tests, audit, and typecheck passed. Deployment remains separate and was not performed.

## Final Worktree Status

The final `git status --short` showed the four task files above as modified or untracked, alongside existing work in `src/lib/errorRegistry.ts`, `src/pages/settings/SystemLogsSettingsSection.tsx`, `.perch/mcp.json.bak`, `.sidebar-lab-harness/cache/`, `.sidebar-lab-harness/shots/`, `src/pages/settings/SystemLogEntryCard.tsx`, and `src/pages/settings/SystemLogFilters.tsx`. The latter was not present in the initial status and appeared during this task, so it is treated as concurrent and unattributed. The `docs/reports/bolu-provider/` directory was already untracked initially; only the named report was created for this task. No Git state was staged, committed, or otherwise rewritten.

Skills used: modern-web-guidance (`forms`)
Documentation standard: ASD-STE100 Simplified Technical English
