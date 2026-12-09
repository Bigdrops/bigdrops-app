# Forensic Comparison of Cloudzyro Backend Archives v14, v15 and v18

- **Date:** 2026-12-08 (task date; the workspace clock rolled to 2026-12-09 during the session)
- **Repository:** `C:\Users\DELL\Desktop\bigdrops-app`
- **HEAD:** `cb465f6b3d7af449d27ff93108212251a3f21930`
- **Classification:** Read-only deployment/runtime investigation
- **Status:** **Completed** - all in-scope archive comparisons were performed. Two external checks remain unverifiable (section 11).

Labels: **OBSERVATION** = established from archive contents, source code or records; **INFERENCE** = explanation supported by observations; **UNVERIFIED** = could not be established.

## 1. Scope and methodology

Compared the three supplied archives as primary evidence of deployed code, never assuming the Git HEAD represents them:

- `C:\Users\DELL\Downloads\Mobile Devices\bourxe-api-version-14.zip`
- `C:\Users\DELL\Downloads\Mobile Devices\bourxe-api-version-15.zip`
- `C:\Users\DELL\Downloads\Mobile Devices\bourxe-api-version-18.zip`

Each was hashed, listed with `tar`, and extracted with `tar -xf` into a fresh directory under `C:\Users\DELL\AppData\Local\Temp\opencode\archive-forensics-20261208\` (outside the repository). No archive code was executed. Each archive contains one top-level folder, `stf5d978b3bea505c3/` (the Cloudzyro site ID), with the project files inside. File diffs below are line-based comparisons of extracted text files.

## 2. Archive identity and integrity

**OBSERVATION**

| Archive | Bytes | ZIP/tar entries | SHA-256 | Extraction |
| --- | --- | --- | --- | --- |
| v14 | 6,719,617 | 1,747 | `66900B4F9C680FBC4D8D771F81249022D2C6C85F8AA7275A6B4ED940A5D99BD0` | `tar` exit 0, 1,538 files |
| v15 | 6,719,617 | 1,747 | `66900B4F9C680FBC4D8D771F81249022D2C6C85F8AA7275A6B4ED940A5D99BD0` | `tar` exit 0, 1,538 files |
| v18 | 6,051,748 | 1,474 | `3F796512CD5E9513CB3E91518C619A7C7B6C6390E2E45781F821CF2D0A6A199D` | `tar` exit 0, 1,283 files |

- All three are valid, readable archives (extraction exit code 0).
- **v14 and v15 are byte-identical** (same size, same SHA-256, same entries). Any difference between the v14 and v15 deployments therefore was not archive content.
- v18 is distinct from both.

## 3. Environment-file inventory

**OBSERVATION**

| Archive | File | Present | Bytes | Variable names |
| --- | --- | --- | --- | --- |
| v14 | `stf5d978b3bea505c3/src/lib/ai-assistant/.vault-runtime.env` | yes | 1,034 | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_GROUP_CHAT_ID`, `POLYFORK_KEY`, `VITE_SENTRY_DSN` |
| v15 | same path | yes | 1,034 | identical name list |
| v18 | - | **no** | - | - |

Other files containing environment-style `KEY=VALUE` declarations:
- v14/v15: `stf5d978b3bea505c3/src/tests/critical/releaseGate.test.js` - test-local constants (`IDS_FILE`, `NOTES_FILE`, `ENTRY_COUNT`, `RUNNER_TEMP`, `LEDGER_FILE`, `CHANGELOG_FILE`, `TOMBSTONES_FILE`, `VERSION_NAME`, `ARCHIVE_OUT`).
- v18: none.

No values are reported. The three distinctions required:

1. **Included in the archive:** `.vault-runtime.env` in v14 and v15 only.
2. **Referenced by application code:** v14/v15 `server.ts:8` references it; v18 `server.ts:23` mentions it only in a comment saying it is never loaded. `.env` is referenced by all versions' `initializeEnvironment()`.
3. **Actually loaded at server initialization:** v14/v15 load `.vault-runtime.env` at import time (`server.ts:34` calls `initializeEnvironment()`); v18 loads only `.env`, and only when `NODE_ENV === 'development'` (`server.ts:26-59`).

## 4. `server.ts` comparison (v14 -> v18)

**OBSERVATION**

| Area | v14 / v15 | v18 |
| --- | --- | --- |
| `initializeEnvironment()` | lines 5-33; called at line 34 | lines 26-58; called at line 59 |
| Files loaded | `.env` **and** `src/lib/ai-assistant/.vault-runtime.env`, unconditionally | `.env` only, and only when `NODE_ENV === 'development'` |
| Platform-vs-file precedence | special override: `SUPABASE_SERVICE_ROLE_KEY` from the file replaced the process value when the file value looked like a JWT and the process value did not; all other variables were set only if unset | process environment is authoritative; `.env` values fill only missing keys |
| Value normalization | `trim()` only | `unquoteEnvValue()` strips matching outer quotes (lines 8-18, used at 49) |
| `/health` body | lines 73-110: `status`, `service`, `uptime`, `timestamp`, plus a `diagnostics` block (`has_service_key`, key lengths, quote flag, key prefix/suffix, `has_bolu_key`, `vault_salt`) | lines 98-115: no `diagnostics` block |
| `.vault-runtime.env` references | line 8 (loaded) | line 23 (comment only) |

Operational significance:
- In v14/v15 the runtime key could be overridden by the bundled file, so the vault key did not depend on the platform configuration. In v18 it depends entirely on the platform-provided environment.
- v14/v15 `/health` disclosed partial key material (prefix/suffix fields). That was a disclosure risk, but it also made key mismatches diagnosable. v18 removed the block, so a key mismatch is no longer visible from `/health`.
- v14's unconditional `.env` loading meant a local `.env` present next to the process would be loaded in production; v18 restricts it to explicit development mode.

## 5. Vault implementation comparison

**OBSERVATION**: `src/lib/ai-assistant/bolu-secret-vault.ts` is **byte-identical** in v14 and v18 (also in v15). Traced behaviour (line numbers are in the identical file):

- **`key_version = 1` key source:** `SUPABASE_SERVICE_ROLE_KEY`, via `deriveServiceRoleMasterKey` - `HMAC-SHA256(salt 'bourxe-bolu-vault-v1', key)` (lines 59, 71, 95-101).
- **`key_version = 2` key source:** `BOLU_ENCRYPTION_KEY` (`deriveDedicatedMasterKey`, lines 60, 78-89).
- **Selection/fallback:** `resolveDecryptionKey` selects strictly by the payload's stored version (lines 194-222). There is **no fallback**: a v1 row is never decrypted with the v2 key. `deriveActiveEncryptionKey` prefers the dedicated key only for *new* writes (109-122).
- **Absent variable:** throws an explicit safe error (lines 208, 216); no silent fallback.
- **Quoted values:** both derivations strip matching outer quotes themselves (lines 79, 98).
- **Algorithm details:** AES-256-GCM, 12-byte random nonce, authentication tag - unchanged between v14 and v18 because the file is identical. Version selection is unchanged too.

## 6. Backend startup and dependencies

**OBSERVATION**: `package.json` is **identical** in v14 and v18: same start scripts, same dependency set, same runtime entry (`bun server.ts` via the backend manifest). No dependency or startup change can explain a difference between the archives.

## 7. Relevant file inventory (v14 vs v18)

Scope: `api/`, `server.ts`, `src/lib/ai-assistant/` - 61 shared files, 1 only in v14, 9 only in v18, 12 changed.

**Only in v14:**
- `src/lib/ai-assistant/.vault-runtime.env` - environment loading (see section 3).

**Only in v18:**
- `api/bolu-approve.ts`
- `src/lib/ai-assistant/bolu-approval-token.ts`
- `src/lib/ai-assistant/bolu-auto-switch.ts`
- `src/lib/ai-assistant/bolu-commercial-derivation.ts`
- `src/lib/ai-assistant/bolu-commercial-state.ts`
- `src/lib/ai-assistant/bolu-proposal-integrity.ts`
- `src/lib/ai-assistant/bolu-send-queue.ts`
- `src/lib/ai-assistant/bolu-task-ownership.ts`
- `src/lib/ai-assistant/hooks/useBoluSendQueue.ts`

**Changed (shared):** `api/bolu-provider-config.ts`, `api/bolu-save.ts`, `server.ts`, `bolu-capabilities.ts`, `bolu-generation.ts`, `bolu-operations.ts`, `bolu-prompt.ts`, `bolu-proposal-engine.ts`, `bolu-reducer.ts`, `bolu-runtime.ts`, `hooks/useBoluConversations.ts`, `hooks/useBoluThread.ts`.

Flags:
- **Environment loading:** `server.ts` (section 4) and the removed `.vault-runtime.env`.
- **Vault encryption/decryption:** unchanged (`bolu-secret-vault.ts` identical).
- **Provider selection, account-pool claims, quarantine, cooldowns, failure classification:** unchanged - `api/bolu-chat.ts`, `routing/bolu-account-pool.ts`, `routing/bolu-error-classifier.ts`, `routing/bolu-policy-router.ts`, `routing/bolu-alternative-discovery.ts`, `bolu-provider.ts` are all in the shared, unchanged set.
- **Approval/proposal lifecycle:** new `bolu-approval-token.ts`, `bolu-proposal-integrity.ts`, `bolu-task-ownership.ts`, `api/bolu-approve.ts` - Gate 1/Gate 2 work, not the vault key path.

## 8. Deployment archive provenance

**OBSERVATION**

| Archive | SHA-256 |
| --- | --- |
| v18 | `3F796512CD5E9513CB3E91518C619A7C7B6C6390E2E45781F821CF2D0A6A199D` |
| Known local archive (given) | `BF19972193A0054D8ECE91B723EB49D74D53700AB69D6968A06A06BE44C0FDCE` - found at `...\Temp\cloudzyro-prep-b45864659cc141608779fc9204976d1b\cloudzyro-server-only.zip`, 6,823,895 bytes, modified 2026-12-07 00:35 |
| Today's local archive | `9B39F0EEC14093928FFFF1795D1126958968C52AF2DC17C4FA7648A54B18171E` - `...\Temp\cloudzyro-server-only.zip` (and the identical copy published in the Checkpoint repo), 6,077,949 bytes |

- v18 **matches neither** local archive.
- v18 vs current working tree under the authorized directories (`api/`, `server.ts`, `src/lib/ai-assistant/`): 70 shared files, **0 changed**, 0 only in v18, 0 only in the tree - they are byte-identical.
- Normalized entry lists of v18 and today's local archive are identical except one directory entry present only locally (`src/components/pdf/renderers/`).

**INFERENCE**: v18 was built from the same source snapshot as the current committed tree (the file sets and every authorized-directory file hash agree). The differing SHA-256 comes from archive metadata (timestamps), not different code. Provenance of the build itself (who built it, from which commit) remains **UNVERIFIED**.

## 9. Last known working version

- **Operator-provided history:** Bolu chat previously worked; an earlier task statement said production was running v17.
- **Independently verified archive evidence:** v14 and v15 (Nov 23 deployments, identical) contain the bundled runtime environment file and load it at startup. Local archives from Dec 6 and Dec 7 (including the known `BF1997...` archive) already contain neither the file nor the loader - their `server.ts` has only the "never loaded" comment. v18 likewise.
- **Existing repository reports** (`docs/reports/cloudzyro-security/cloudzyro-remediation-readiness.md`, `.../phase-4-implementation-review.md`) record a November 21 incident (Version 11 -> 12) where the platform-held service-role key did not match the key that had encrypted the provider rows, so every provider decryption failed until the bundled runtime environment file overrode the key. The same report also records an **operator confirmation** that the platform now supplies the correct legacy key input - operator-provided, not independently verified.
- Routing events from 2026-12-08 (successes at 07:30 and 07:50 UTC, decrypt failures at 10:19 UTC) show a working and a failing runtime the same day, but the events do not record which host produced each one.

**Conclusion: UNKNOWN.** The last version where production chat verifiably worked cannot be established. v15 is the last archive *in evidence* that shipped the key override; whether v16 or v17 still worked depends on the platform key at the time and cannot be reconstructed from the available records.

## 10. Root-cause assessment

### OBSERVATIONS

1. v14/v15 shipped `.vault-runtime.env` (1,034 bytes, includes `SUPABASE_SERVICE_ROLE_KEY`) and `server.ts` loaded it, overriding the platform key with the bundled one.
2. v18 ships no environment file and never loads one; it uses the platform environment only.
3. `bolu-secret-vault.ts` is identical in v14 and v18: every stored row (`key_version = 1`, all 9 rows) needs the `SUPABASE_SERVICE_ROLE_KEY`-derived key, with no fallback to any other key.
4. The provider-selection, claim, classifier, policy and pool code is unchanged between v14 and v18.
5. The hosted routing log records runtime-wide AES-GCM authentication failures during credential decryption on 2026-12-08 (four connections in seconds), while the same rows succeeded hours earlier.
6. The connection rows are structurally intact (correct nonce/tag encoding) and healthy (no quarantine, cooldown or failures).
7. v18 was built from the same source as the current tree.

### INFERENCES

- The failure is a **vault key mismatch in the runtime**, not a provider, model, quarantine or cooldown problem.
- The removal of the bundled key override (observation 1 -> 2) is the archive-level change that makes such a mismatch possible. In v14/v15 a wrong platform key was masked; in v18 it is fatal.
- Because all rows are `key_version = 1` (observation 3), the key input involved is `SUPABASE_SERVICE_ROLE_KEY`.

### UNVERIFIED

- The current value/format of Cloudzyro's `SUPABASE_SERVICE_ROLE_KEY` (and every other Cloudzyro environment variable) - the Cloudzyro MCP tools cannot read environment variables, and none were inspected.
- Which host produced each routing event.
- The exact deployed version at the moment of the reported failures (v18 is live now; the archive contents are verified, the runtime history is not).

### Most likely explanation

**The Cloudzyro runtime's `SUPABASE_SERVICE_ROLE_KEY` does not match the key that encrypted the `key_version = 1` provider credentials, and v18 (unlike v14/v15) no longer overrides it with the bundled runtime environment file.**

This is supported by the archive evidence (the only decryption-relevant difference between working-era and current archives) and the runtime failure records. It is not fully verified because the Cloudzyro environment cannot be read. No claim is made about the platform key's actual value.

## 11. Verification limitations

- Cloudzyro environment values are not accessible to the available MCP tools; no attempt was made to bypass that.
- The archives expose code, not the platform state. v16 and v17 archives were not supplied.
- Event records do not attribute requests to a host.
- Archive SHA-256 values are not reproducible across builds (tar metadata), so hash equality cannot be used as provenance; file-level hashing was used instead.

## 12. Cleanup

The extraction directory `C:\Users\DELL\AppData\Local\Temp\opencode\archive-forensics-20261208` was created for this investigation only. It was deleted after analysis, and its non-existence was confirmed. The three source archives were not deleted.

---

**Final status: Completed** - all in-scope comparisons completed and this report written.
