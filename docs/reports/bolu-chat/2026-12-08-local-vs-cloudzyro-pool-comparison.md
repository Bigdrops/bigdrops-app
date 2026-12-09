# Localhost vs Cloudzyro: Bolu AI Failure Investigation

- **Date:** 2026-12-08
- **Repository:** `C:\Users\DELL\Desktop\bigdrops-app`
- **HEAD at investigation:** `cb465f6b3d7af449d27ff93108212251a3f21930`
- **Task classification:** Audit / read-only investigation
- **Status:** Completed (report produced; two checks remain unavailable, listed in section 11)

Labels used below: **OBSERVATION** = verified fact with evidence; **DECISION** = approved requirement; **PROPOSAL** = unapproved possible fix.

## 1. Executive summary

**OBSERVATION**: The failure is not an AI-provider problem. The routing event log in the hosted database records a server-side credential decryption failure on the Cloudzyro side:

> `Server failed to decrypt connection credential: Unsupported state or unable to authenticate data`

At `2026-12-08 10:19:21-10:19:26 UTC` this happened to **four different connections in a row** (`d8c7b0a6`, `dac7dbb5`, `22c9bdf9`, `0d1432cb`), each after the routing engine had successfully selected and claimed it. The same connection `dac7dbb5` had inference **successes at 07:30 and 07:50 UTC** the same day. The connection rows are healthy: enabled, in pool, `health_status = healthy`, no cooldown, zero consecutive failures, `key_version = 1`.

Because every connection fails identically on one runtime while another runtime decrypts them, the divergence is the **vault key material available to the Cloudzyro process**, not the provider, the connection row, quarantine or cooldowns. For `key_version = 1` rows, that key is derived from `SUPABASE_SERVICE_ROLE_KEY` (`src/lib/ai-assistant/bolu-secret-vault.ts:95-101`), so the most likely cause is that variable's value on Cloudzyro being different from the one that encrypted the credentials (section 10). That variable cannot be read on Cloudzyro through the available MCP tools, so the exact value mismatch is unverified.

## 2. Evidence and its source

| # | Evidence | Source |
| --- | --- | --- |
| E1 | Localhost serves `/api/bolu-chat` from the Vite dev server on port 5000 by `ssrLoadModule` of `api/bolu-chat.ts` | `vite.config.js:20-100` (plugin), `vite.config.js:141` (`port: 5000`) |
| E2 | Local `.env`: Supabase URL project ref `xqlp...wybh`, `SUPABASE_SERVICE_ROLE_KEY` present, `BOLU_ENCRYPTION_KEY` absent, no `BOLU_PROVIDER_*` present | read by a presence-only script (values never printed) |
| E3 | Linked hosted project is `xqlp...wybh` | `supabase/database-workflow.md:7`, `supabase/.temp/project-ref` |
| E4 | Production site `bourxe-api`: Live; **Version 18** (December 8, 10:18 AM, Upload by BIGDROPS) is live now; **Version 17** (December 7, 6:02 AM, AI tool) was live until then | Cloudzyro MCP `get_site`, `list_versions` |
| E5 | Version 17 deployment id `dp2d24f5f49b30ffc7` | Cloudzyro MCP `get_deployment({ site: 'bourxe-api', version: 17 })` |
| E6 | `dac7dbb5...` row: provider `100milionseek`, model `deepseek-v4.1-flash-free`, healthy, enabled, in pool, no cooldown, 0 failures, `key_version = 1`, empty `model_cooldowns` | read-only `supabase db query --linked` on `app_ai_provider_connections` |
| E7 | `5aa35c63...` row: provider `plamo`, models `plamo-3.1-prime`/`plamo-3.0-prime`, healthy, enabled, in pool, no cooldown, 0 failures, `key_version = 1` | same query |
| E8 | At 10:19 UTC four connections were `selected` then recorded `failover` HTTP 500 with the decrypt error; at 10:19:56 `f5aaa2cd` got `Model "DeepSeek" was not found` (HTTP 404) | `app_ai_routing_events` |
| E9 | `dac7dbb5` had `request_started` + `success` events at 07:30 and 07:50 UTC today | `app_ai_routing_events` |
| E10 | `app_ai_provider_routing`: `routing_enabled = true`, primary connection `9ce3ac70...` | read-only query |
| E11 | All 9 connection rows are `key_version = 1`; stored nonce/tag text lengths (16/24 base64 chars) are consistent with 12-byte nonces and 16-byte GCM tags | length-only query |
| E12 | MCP `initialize` on the Cloudzyro endpoint answered HTTP 401 earlier today with the stored OpenCode token; the token store was later re-authenticated by the operator | direct MCP probe (token never printed) |

Supplied observations not independently verified: that production was on v17, that both environments select `dac7dbb5`, the ~350 ms response time, and that the approval secret is not needed for chat. The version claim is now outdated (E4).

## 3. Localhost backend identity

**OBSERVATION**
- Localhost `:5000` is the Vite dev server. Its `api-dev-server` middleware intercepts `/api/*`, loads `.env` into `process.env` for the SSR context only (`vite.config.js:11-18`), resolves `api/<route>.ts`, and executes the exported HTTP method in-process (`vite.config.js:40-84`). So local and production run the **same handler source**, but in different runtimes.
- Supabase project ref used locally: **`xqlp...wybh`** (masked; E2, E3).
- Provider configuration source locally: environment variables are absent for providers, so `api/bolu-chat.ts` uses the **database pool** via the admin client (`api/bolu-chat.ts:449-450`); the env fallback (`bolu-provider.ts` config) is only reached when no admin client exists (`api/bolu-chat.ts:856-871`).
- Runtime configuration difference: local runs Node/Bun through Vite SSR with `NODE_ENV` unset in the dev-server process; Cloudzyro runs the packaged archive with `bun server.ts` (`package.backend.json`), where `NODE_ENV` is platform-supplied (value unverified).

## 4. Cloudzyro deployment provenance

**OBSERVATION**
- **Deployment date:** v17 went live on **December 7, 06:02 AM** (console-local time zone unknown), message `Deploy BOUXRE backend (bun server)`, by "AI tool", deploy id `dp2d24f5f49b30ffc7`. It was superseded by **v18 on December 8, 10:18 AM** (`Upload by BIGDROPS`), which is live now (E4, E5).
- **Archive creation date:** **UNKNOWN**. No archive is stored in the repository, and the Cloudzyro tools expose versions and deployments, not archive bytes or build timestamps.
- **Source commit:** **UNKNOWN**. It cannot be inferred from the current HEAD, and none of the deployment records expose a commit.
- **Does the deployed archive match the current working tree?** **UNKNOWN** for the same reason.

Candidate changes after v17 (from `git log --since 2026-12-07 -- api src/lib/ai-assistant server.ts`, times in author local +0100):
- `4e8cd18a` (Dec 7, 07:46 +0100): `api/bolu-provider-config.ts`, `src/pages/settings/bolu-provider/ConnectionDialog.tsx` - the only server-side file here.
- `e58218be` (Dec 7, 07:46 +0100): client-only (`BoluChatWorkspace.tsx`, offline banner, send queue, hook, tests).
- `218e13bd` (Dec 8, 11:01 +0100): includes the server-reachable `src/lib/ai-assistant/bolu-capabilities.ts` plus client files.

Whether any of these is in v18 depends on when v18's archive was built (time zone and build time unknown). Notably, `api/bolu-chat.ts`, `bolu-provider.ts`, `routing/bolu-account-pool.ts` and `bolu-secret-vault.ts` have **not changed since 2026-11-21** (`e336ce2c`), before v17 - so the decryption and 409 code itself is identical across v17, v18 and the local tree, unless the archive came from another branch.

## 5. Relevant code differences

**OBSERVATION**: No difference between the deployed-era code (v17/v18 era) and the current tree could be established in the modules that produce the failure, because provenance is unverifiable (section 4). The last changes to the critical modules predate v17:

- `src/lib/ai-assistant/bolu-secret-vault.ts` - last change `e336ce2c` (2026-11-21): vault key derivation and false-quarantine fix.
- `src/lib/ai-assistant/routing/bolu-account-pool.ts` - last change `e336ce2c`.
- `api/bolu-chat.ts`, `src/lib/ai-assistant/bolu-provider.ts` - no changes since Dec 7 (see the log in section 4).

## 6. Exact HTTP 409 / MODEL_UNAVAILABLE execution path

All 409s are produced in `api/bolu-chat.ts`. There are two distinct branches.

### Path A - pinned connection cannot be claimed (before any provider request)

`api/bolu-chat.ts:457-474`: when the request carries an explicit `connectionId` (not `auto`), `claimExactConnection` runs at line 458; on `null` the handler returns HTTP 409 `MODEL_UNAVAILABLE` (lines 463-472) with `reason: 'The selected AI connection is unavailable, cooling down, or quarantined.'` and alternatives.

`claimExactConnection` (`bolu-account-pool.ts:159-224`) returns `null` when:
- the row is missing or `is_enabled = false` (167-179);
- `health_status = 'quarantined'` (181-185);
- `account_cooldown_until > now()` (187-195);
- **`decryptVaultSecret` throws** (197-223; catch at 220-223 logs but records nothing).

Model-specific, connection-specific or global: connection-specific for the first three; global if the key is broken (affects every connection).

### Path B - provider request failed after a successful claim (after a provider request)

`api/bolu-chat.ts:489-586` for the pinned connection and `739-788` for the pool loop: the adapter call is made, the failure is classified (`classifyProviderError`), `recordAiFailure` runs, and if it is not `invalid_request` the handler returns HTTP 409 `MODEL_UNAVAILABLE` (lines 575-585) with `reason: classified.safeSummary` and alternatives.

Conditions that reach it: 401/403 (account semantics), 402, 403 model/permission, 404 model, 408/5xx, 429, network/timeout - any category that is retryable-transient after the one in-connection retry, or non-retryable but not `invalid_request`. Model-specific or connection-specific depending on classification.

### Non-409 unavailability responses

- `503 provider_pool_exhausted` (`api/bolu-chat.ts:841-845`) when the auto loop ends with no claimed connection and no provider diagnostics - this is what a decrypt failure in the auto path produces (`lastDiagnostics` stays null).
- `503 provider_infrastructure_unavailable` (846-853) on a database runtime exception.
- `503 unconfigured` (862, 867-871) for mock-in-production or missing Supabase config.

### Significance for this case

A `key_version = 1` decryption failure produces Path A's 409 when the user pinned a model, and the 503 pool-exhausted response in Auto mode. The recorded 10:19 cascade is the Auto path (`selected` events are emitted only by `claim_eligible_ai_connection`, `supabase/migrations/20261115150000_bolu_per_connection_model_selection.sql:113-120`), while `claimExactConnection` records no events - which is consistent with the user seeing a 409 from the pinned path that does not appear in the event log.

## 7. Connection lifecycle comparison

| Step | Code | Localhost | Cloudzyro |
| --- | --- | --- | --- |
| 1. Request received | `api/bolu-chat.ts:390` | runs | runs |
| 2. Candidates loaded | 449-450 admin client; 457 exact; 632-644 policy | DB pool | DB pool (unverified) |
| 3. Connection selected | SQL RPC `claim_eligible...` (migration `20261115150000:32-131`) or exact read | OBSERVED success events for `dac7dbb5` | OBSERVED `selected` events |
| 4. Connection claimed | SQL update `last_selected_at`, `total_selections` (113-120) | OK | OK (selected logged) |
| 5. Credential retrieved + decrypted | `bolu-account-pool.ts:98-120` / `197-223` | **works** (successes) | **fails**: `Unsupported state or unable to authenticate data` |
| 6. Model validated | `api/bolu-chat.ts:476-484`, `677-690` | reached | **not reached** on the failing attempts |
| 7. Cooldown / quarantine | SQL 76-91; exact 181-195 | clean in DB | clean in DB |
| 8. Provider request | 491 / 699 | initiated | not initiated in the failing attempts (the 404 attempt did reach it) |
| 9. Response classified | `bolu-error-classifier.ts` | - | - |
| 10. Recorded | `recordAiFailure` / `recordAiSuccess` | success | failover 500 recorded |
| 11. Fallback | 780-788, loop 646-835 | n/a | tried 4 connections, then `f5aaa2cd` |
| 12. Response | 409 / 503 / 200 | 200 | 409 or 503 (inferred) |

**First divergence: step 5** - credential decryption inside the server process. This is directly evidenced for the Cloudzyro-side attempts (E8) and for local success (E9).

## 8. Database-state comparison

Method: the documented read-only workflow (`supabase db query --linked`, `supabase/database-workflow.md:54`, CLI installed, repo linked to `xqlp...wybh`). No writes, no migrations, no function creation.

| Field | `dac7dbb5...` | `5aa35c63...` |
| --- | --- | --- |
| provider | `100milionseek` | `plamo` |
| model / allowed | `deepseek-v4.1-flash-free` / same | `plamo-3.1-prime` / `plamo-3.1-prime`, `plamo-3.0-prime` |
| `health_status` | healthy | healthy |
| `is_enabled` / `in_pool` | true / true | true / true |
| `account_cooldown_until` | null | null |
| `consecutive_failures` | 0 | 0 |
| `key_version` | 1 | 1 |
| last error code | null | null |
| `model_cooldowns` | `{}` | `{}` |

**OBSERVATION**: the rows are not quarantined, not cooling down, and carry no failure metadata, so quarantine/cooldown cannot explain the 409 for these IDs. `routing_enabled` is true and the primary connection is `9ce3ac70...`, not `dac7dbb5` (manual selection overrides the primary).

**LIMITATION**: whether Cloudzyro uses the **same** Supabase project cannot be verified - its environment is not readable. Locally it is `xqlp...wybh`. The decrypt-failure events above exist in this project's database, which is consistent with (but not proof of) Cloudzyro writing here.

## 9. Runtime configuration comparison

Presence only; no values are shown.

| Variable | Localhost | Cloudzyro |
| --- | --- | --- |
| `VITE_SUPABASE_URL` / `SUPABASE_URL` | present, `xqlp...wybh` | UNVERIFIED (MCP cannot read env) |
| `VITE_SUPABASE_ANON_KEY` | present | UNVERIFIED |
| `SUPABASE_SERVICE_ROLE_KEY` | present | UNVERIFIED - the most suspect variable |
| `BOLU_ENCRYPTION_KEY` | absent (irrelevant for v1 rows) | UNVERIFIED |
| `BOLU_PROVIDER_API_KEY` / `_NAME` / `_BASE_URL` / `_MODEL` / `_MODE` | absent (DB pool only) | UNVERIFIED |
| `has_bolu_key` | pool credentials exist | UNVERIFIED |
| `NODE_ENV` | unset in the Vite dev process | platform-supplied, live value unverified (guide §5.2) |
| Routing flag | DB: true (shared) | DB: true |

**OBSERVATION**: no runtime variable can be read from Cloudzyro through the Cloudzyro MCP tools, which explicitly cannot see environment variables. The deployment guide itself marks the live production environment as unverified.

## 10. Most likely root cause

**Most likely divergence (supported, not fully verified): a vault-key mismatch in the Cloudzyro runtime, most likely a different `SUPABASE_SERVICE_ROLE_KEY` value than the one that encrypted the pool credentials.**

Evidence chain:
1. The recorded failure is an AES-GCM authentication failure during credential decryption (E8) - before the provider request.
2. It affected four distinct connections in seconds, so it is runtime-wide, not per-connection (E8).
3. All rows are `key_version = 1` (E11); v1 keys derive from `SUPABASE_SERVICE_ROLE_KEY` via HMAC-SHA256 (`bolu-secret-vault.ts:95-101, 194-225`).
4. Another runtime with the local key material decrypts and infers successfully with the same rows (E9).
5. Rows are structurally intact (base64 nonce/tag lengths match AES-GCM parameters, E11), so corrupted ciphertext is unlikely.

**UNKNOWN**: the actual Cloudzyro value of `SUPABASE_SERVICE_ROLE_KEY` - it cannot be inspected, and by policy it was not decrypted or printed.

## 11. Alternative explanations and unresolved questions

- **Deployed archive from a different branch/version** with different key-derivation code. Low likelihood: the module is unchanged since 2026-11-21, but archive provenance is unverifiable.
- **Cloudzyro points at a different Supabase project.** If so, the events read here would belong to another server; cannot be ruled out without production env access.
- **The 10:19 cascade came from a second server instance** (e.g., another local process), not production. The pattern (4-connection cascade, then a 404 attempt) looks like the auto path, and localhost is reported to work, but host attribution is not recorded in the events.
- **v18 timing correlation:** v18 went live at 10:18 AM console time and the cascade is 10:19 UTC. Whether these are minutes or an hour apart depends on the console time zone (UNKNOWN). A redeploy does not normally change environment variables.
- **Secondary issue (separate):** `f5aaa2cd` returned `Model "DeepSeek" was not found` (404) at 10:19:56 - a model-name/allow-list mismatch independent of the vault failure.
- **Reported UI messages:** the repo has no backend string `No AI is available`; the closest frontend texts are `No AI model is available right now.` (`assistant-model-negotiation.tsx:52`) and the "AI Not Configured" model pill (`BoluChatWorkspace.tsx`). The exact message the user saw is unverified.

**UNAVAILABLE CHECKS**: Cloudzyro environment variables, archive contents/provenance, and which host produced each routing event.

## 12. Recommended next diagnostic step

**PROPOSAL** (not implemented): add a read-only, authenticated diagnostic that prints no secrets - only `deriveServiceRoleMasterKey() !== null`, `deriveDedicatedMasterKey() !== null`, the active key version, and a short non-reversible fingerprint (e.g., the first 8 hex characters of SHA-256 over the derived master key). Run it against the localhost backend and the Cloudzyro backend and compare the fingerprints: equal fingerprints mean the key is not the divergence; different ones confirm it. As an immediate no-code alternative, the operator can compare the Cloudzyro console's `SUPABASE_SERVICE_ROLE_KEY` against the local one without displaying either value. The `f5aaa2cd` model-name 404 should be tracked separately.

No fix was implemented, and no provider, credential, cooldown or quarantine state was changed.
