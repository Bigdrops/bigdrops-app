# Bolu Provider Discovery and Pool Investigation

This report was written by OpenAI Codex on 2026-12-06 via Codex desktop.

## 1. Repository State

- **HEAD:** `8513959937ab894aa37906380919451c001d7763` (from `git rev-parse HEAD`).
- **Initial `git status --short`:** only these pre-existing untracked paths were present:
  - `.perch/mcp.json.bak`
  - `.sidebar-lab-harness/cache/`
  - `.sidebar-lab-harness/shots/`
- **Final status:** the two implementation files listed in Section 4 are modified; the three pre-existing untracked paths remain; this report is the only task-created untracked path.
- No existing files were reverted. No deployment or database operation occurred.

## 2. Discovery Path and Model Validation

### OBSERVATION — Saved provider connection

The **Models** action on a saved connection is wired as follows:

1. `ConnectionCard` calls its `onDiscover(connection.id)` callback.
2. `BoluProviderSettingsSection.handleDiscover` calls `boluProviderApi.discover({ connectionId: id })`.
3. `src/pages/settings/bolu-provider/api.ts` posts the `discover` action to `/api/bolu-provider-config`.
4. `api/bolu-provider-config.ts` dispatches to `handleDiscover`, which calls `resolveTestTarget` and `discoverAdapterModels`.

The saved-connection branch loads the decrypted config and does not require a model override before discovery.

### OBSERVATION — Unsaved custom connection

The dialog's **Discover models** action is `ConnectionDialog.handleDiscover`. It sends `inlineTarget()`, which contains the entered base URL, protocol, authentication scheme, API key, and `model: effectiveModel || undefined`.

Before this correction, `resolveInlineTarget` in `api/bolu-provider-config.ts` required a non-empty model whenever the provider had no catalogue default. For a custom provider with an empty model field, it returned HTTP 400 with `A model identifier is required.` before `handleDiscover` could request the model list. This was the discovery defect.

`discoverAdapterModels` in `src/lib/ai-assistant/provider-adapters.ts` requests the provider's `/models` endpoint using the base URL and authentication headers. It does not use the model field. The correction now makes the model optional only for discovery. Inline connection tests still use the default `requireModel: true` behavior. Save validation remains in `handleCreate` and the dialog's `handleSave`.

Provider-list failures already retain provider response details through `classifyProviderFailure` and `readProviderErrorBody`. The API returns that diagnostic, and the settings UI displays `diagnostics.message`.

## 3. Pool and Quarantine Findings

### OBSERVATION — Discovery failures do not quarantine connections

`handleDiscover` caches models only after a successful response. A failed discovery response is returned to the UI; it is not sent to `recordTestResult` or `recordAiFailure`. Therefore a discovery 400 or 404 cannot itself quarantine a connection through this code path.

### OBSERVATION — Inference errors are recorded per connection

`api/bolu-chat.ts` calls `classifyProviderError` and `recordAiFailure` for the specific connection used by that inference attempt. The migration function `record_ai_connection_failure` updates that connection row:

- Authentication failures, including HTTP 401, set `health_status = 'quarantined'`.
- A 403 is quarantined only when classified as account authentication failure, such as an invalid or revoked key. Other 403 permission failures are scoped to the model/provider and do not quarantine the connection.
- A 404 is scoped to the model and adds a model cooldown. It does not quarantine the connection.
- A 400 is classified as an invalid request. It records the error but does not quarantine or set a cooldown.
- Rate limits, quota exhaustion, provider/network failures, and other account-level conditions can set an account cooldown or a non-quarantined health state according to their category and scope.

`claimEligibleConnection` and `claimExactConnection` reject quarantined connections. Expired account and model cooldowns become eligible through time checks. A successful inference clears account cooldown and sets the connection healthy. A successful connection test also sets that connection healthy and resets its consecutive-failure count. These effects are scoped to one connection.

### OBSERVATION — Shared configuration can produce similar failures, but is not a shared quarantine mechanism

`resolveProviderDefaults` applies a provider catalogue's base URL unless the connection supplies an override. Connections for the same catalogue provider can therefore use the same endpoint. New connections also share a default timeout unless one is supplied. A bad common endpoint or provider-side condition could produce similar errors across several connections.

The `BOLU_PROVIDER_*` values read by `getBoluProviderConfig` are a legacy configuration path. They are not applied to each stored connection's adapter config during normal pool selection. They do not create a provider-wide quarantine. No direct code path was found that propagates one connection's quarantine state to other connections.

### UNKNOWN — Cause of the reported shared failure

Repository source alone does not identify the active production connection values or the actual failed provider responses. It cannot establish that a shared base URL, timeout, key, provider setting, or upstream error caused the reported failure.

To distinguish these causes, an authorized operator would need sanitized inference-event details for the affected attempts: timestamp, connection ID, provider ID, model ID, HTTP status, classified category and scope, event type, cooldown, and safe reason summary. For each affected connection, compare only the base URL host/path, protocol, configured timeout, health status, cooldowns, and sanitized last error fields. Do not collect API-key values or encrypted credentials.

## 4. Fix Made

The discovery resolver now accepts an empty model for the discovery action. Tests and saves continue to require a model. `handleDiscover` is exported so the test can call the real handler directly with a mocked provider response; the test does not contact a live provider.

Files changed:

- `api/bolu-provider-config.ts` — added an explicit resolver option and disabled the model requirement only in `handleDiscover`.
- `src/tests/ai-assistant/server.test.ts` — added a behavioral test that invokes the real discovery handler with an empty model, verifies a `GET` to `/models`, and confirms the returned model list.

No pool, quarantine, authentication, vault, approval, save, or database code was changed.

## 5. Verification Results

- `bun run audit:load` — **passed**, exit code 0. The audit reported existing repository-wide oversized-file, broad-select, component-fetch, and high-limit findings.
- `bun run typecheck` — **passed**, exit code 0.
- `bun test src/tests/ai-assistant/server.test.ts` — **passed**, 19 passed, 2 skipped, 0 failed. The two skips are the existing Windows file-symlink capability skips.
- The new behavioral discovery test passed. Its provider response was mocked and contained only a fixture model ID.
- No production provider request, database query, migration, deployment, or `bun run build` was run.

## 6. Backend Redeploy Requirement

The correction changes `api/bolu-provider-config.ts`, which is part of the Cloudzyro backend. A backend redeploy is required for the fix to affect production. No deployment was performed or authorized in this task.

## 7. Status

**Completed** — the model-discovery validation defect was corrected, focused verification passed, and the shared failure was assessed from repository code. The actual production cause remains unknown without sanitized runtime event evidence.

Skills used: modern-web-guidance (`forms`, `validate-input-after-interaction`)
Documentation standard: ASD-STE100 Simplified Technical English
