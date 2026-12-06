# Cloudzyro Deployment Security and Documentation Consistency Audit

**Audit Date:** 2026-12-06  
**Task Classification:** Strictly Read-Only Security Audit & Documentation Review  
**Repository:** `C:\Users\DELL\Desktop\bigdrops-app`  
**Primary Document Reviewed:** [`docs/integrations/cloudzyro-deployment.md`](../../integrations/cloudzyro-deployment.md)  
**Related Document Reviewed:** [`docs/integrations/persistent-bun-vps-deployment.md`](../../integrations/persistent-bun-vps-deployment.md)  
**Audit Status:** Completed  

> **Evidence Classification:**
> - **OBSERVATION:** Directly verified in repository files, scripts, configuration, or local filesystem state.
> - **REFERENCE:** Verified from platform documentation or prior operational records.
> - **PROPOSAL:** Recommended remediation or architectural improvement (not currently implemented).
> - **UNKNOWN:** Platform internals or runtime state that cannot be independently verified under read-only constraints.

---

## 1. Executive Verdict

**Current Safety Verdict: CONDITIONALLY USABLE WITH MATERIAL SECURITY DEFECTS (NOT RECOMMENDED FOR CONTINUED PRODUCTION DEPLOYMENT WITHOUT REMEDIATION)**

While the core application authentication boundary (`Authorization: Bearer <jwt>` validated via Supabase Auth and `verifyPlatformAdmin`) and AES-256-GCM provider-key encryption (`bolu-secret-vault.ts`) are sound, the **Cloudzyro packaging and runtime-loading pipeline introduces two High-severity and three Medium-severity security weaknesses**:

1. **Unfiltered Plaintext `.env` Bundling (`HIGH`):** [`scripts/build-cloudzyro-backend-zip.cjs`](../../../scripts/build-cloudzyro-backend-zip.cjs) copies the developer's entire local `.env` file unfiltered into `src/lib/ai-assistant/.vault-runtime.env` inside the upload archive. This bundles unrelated high-privilege credentials (including `DATABASE_URL` and `POLYFORK_KEY`) alongside `SUPABASE_SERVICE_ROLE_KEY` and `TELEGRAM_BOT_TOKEN` in plaintext inside the deployment artifact.
2. **Unauthenticated `/health` Credential Metadata Exposure (`HIGH`):** [`server.ts`](../../../server.ts) exposes `raw_key_len`, `clean_key_len`, `key_prefix` (first 5 characters), `key_suffix` (last 5 characters of the `SUPABASE_SERVICE_ROLE_KEY` JWT signature), `has_bolu_key`, and `vault_salt` (`bourxe-bolu-vault-v1`) on unauthenticated `GET /`, `/health`, and `/api/health` endpoints.
3. **Arbitrary `Origin` Reflection with `Access-Control-Allow-Credentials: true` (`MEDIUM`):** Both [`server.ts`](../../../server.ts) and [`api/bolu-provider-config.ts`](../../../api/bolu-provider-config.ts) reflect any incoming `Origin` header verbatim while advertising `Access-Control-Allow-Credentials: true`.
4. **Missing `.gitignore` Protection for `.vault-runtime.env` & Persistent Temp Stage (`MEDIUM`):** `.gitignore` ignores `.env` and `.env.*`, which does **not** match `.vault-runtime.env`. Additionally, `%TEMP%\cloudzyro-stage` remains on disk (`OBSERVATION`: verified present at audit time) containing plaintext `.env` secrets after packaging completes.
5. **Contradictory Deployment Documentation (`LOW`):** [`docs/integrations/persistent-bun-vps-deployment.md`](../../integrations/persistent-bun-vps-deployment.md) instructs operators never to include `.env` in archives and documents an incorrect hostname, start script, port, and dependency pruning procedure compared to the live Cloudzyro pipeline.

**Before the next production deployment**, the team must remove `.env` bundling (or strictly filter/migrate secrets to Cloudzyro platform environment variables), strip credential metadata (`key_prefix`, `key_suffix`, `raw_key_len`, `clean_key_len`, `vault_salt`) from public `/health` responses, and clean up `%TEMP%\cloudzyro-stage` after packaging.

---

## 2. Scope and Methodology

- **Authorization:** Strictly read-only inspection of repository source files, packaging scripts, configuration manifests, `.gitignore`, `.env.example`, `.env` variable *names* (zero secret values read or printed), and documentation.
- **Prohibited Actions Observed:** No code, scripts, manifests, environment files, or documentation were modified; no archives were generated or uploaded; no Cloudzyro, Vercel, or Supabase production systems were accessed or mutated; no Git state was altered.
- **Inspected Artifacts:**
  - [`scripts/build-cloudzyro-backend-zip.cjs`](../../../scripts/build-cloudzyro-backend-zip.cjs)
  - [`server.ts`](../../../server.ts)
  - [`package.backend.json`](../../../package.backend.json) & [`package.json`](../../../package.json)
  - [`.gitignore`](../../../.gitignore) & [`.env.example`](../../../.env.example)
  - [`src/lib/ai-assistant/bolu-secret-vault.ts`](../../../src/lib/ai-assistant/bolu-secret-vault.ts)
  - [`src/lib/ai-assistant/bolu-auth.ts`](../../../src/lib/ai-assistant/bolu-auth.ts)
  - [`api/bolu-chat.ts`](../../../api/bolu-chat.ts), [`api/bolu-save.ts`](../../../api/bolu-save.ts), [`api/bolu-provider-config.ts`](../../../api/bolu-provider-config.ts), [`api/ai-usage.ts`](../../../api/ai-usage.ts), [`api/upload-payment-attachment.ts`](../../../api/upload-payment-attachment.ts), [`api/edit-payment-caption.ts`](../../../api/edit-payment-caption.ts)
  - [`docs/integrations/cloudzyro-deployment.md`](../../integrations/cloudzyro-deployment.md)
  - [`docs/integrations/persistent-bun-vps-deployment.md`](../../integrations/persistent-bun-vps-deployment.md)

---

## 3. Architecture and Secret-Flow Overview

```mermaid
flowchart TD
    ENV["Local .env<br/>(VITE_*, SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL,<br/>TELEGRAM_BOT_TOKEN, POLYFORK_KEY)"]
    PKG["scripts/build-cloudzyro-backend-zip.cjs<br/>Copies ENTIRE .env unfiltered"]
    STAGE["%TEMP%/cloudzyro-stage/<br/>src/lib/ai-assistant/.vault-runtime.env<br/>(Persists on disk in plaintext)"]
    ZIP["%TEMP%/cloudzyro-server-only.zip<br/>(6.75 MB plaintext archive)"]
    MCP["Cloudzyro MCP / Upload API<br/>(HTTPS PUT + deploy_upload)"]
    CZENV["Cloudzyro Platform Env Vars"]
    BOOT["server.ts: initializeEnvironment()<br/>Loads .env & .vault-runtime.env"]
    VAULT["bolu-secret-vault.ts<br/>v2: BOLU_ENCRYPTION_KEY<br/>v1: HMAC(SUPABASE_SERVICE_ROLE_KEY, VAULT_SALT_V1)"]
    HEALTH["GET /health (Unauthenticated)<br/>Exposes key_prefix, key_suffix, lengths, vault_salt"]

    ENV --> PKG
    PKG --> STAGE
    STAGE --> ZIP
    ZIP -->|"OAuth Bearer + Single-Use HTTPS URL"| MCP
    MCP --> BOOT
    CZENV --> BOOT
    BOOT --> VAULT
    BOOT --> HEALTH
```

---

## 4. Runtime Vault Investigation

### 4.1 What `.env` File Is Read and What Enters the Archive
- `OBSERVATION`: [`scripts/build-cloudzyro-backend-zip.cjs`](../../../scripts/build-cloudzyro-backend-zip.cjs#L39-L43) checks `fs.existsSync('.env')` in the current working directory and executes `fs.copyFileSync('.env', vaultEnvDest)` where `vaultEnvDest` is `src/lib/ai-assistant/.vault-runtime.env` inside the staging directory.
- `OBSERVATION`: The copy is **verbatim** — there is no filtering, transformation, or encryption. Inspection of local `.env` variable names (values not read) shows it contains:
  - Frontend-public variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_SENTRY_DSN`
  - High-privilege backend variables: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_GROUP_CHAT_ID`
  - Unrelated/sensitive local credentials not used by `server.ts` or `api/`: `DATABASE_URL` (direct PostgreSQL connection string) and `POLYFORK_KEY`.
- `OBSERVATION`: All of these variables enter `cloudzyro-server-only.zip` in **plaintext**.

### 4.2 Git Tracking and `.gitignore` Coverage
- `OBSERVATION`: `git ls-files "*vault-runtime*" "*.env*"` confirms only `.env.example` is tracked in Git.
- `OBSERVATION`: [`.gitignore`](../../../.gitignore#L14-L16) contains `.env`, `.env.*`, and `!.env.example`. Because `.vault-runtime.env` starts with `.vault`, **`.gitignore` does NOT ignore `.vault-runtime.env`**. If a developer or script ever places `.vault-runtime.env` inside the repository working tree instead of `%TEMP%`, `git status` will treat it as an untracked file eligible for `git add`.

### 4.3 Backend Loading and Precedence (`server.ts`)
`OBSERVATION`: [`server.ts`](../../../server.ts#L5-L34) runs `initializeEnvironment()` at module load time, reading `.env` and `src/lib/ai-assistant/.vault-runtime.env`:
- **For `SUPABASE_SERVICE_ROLE_KEY`:** If the file value starts with `eyJ` AND `process.env.SUPABASE_SERVICE_ROLE_KEY` is either unset OR does not start with `eyJ`, `server.ts` **overwrites** `process.env.SUPABASE_SERVICE_ROLE_KEY` with the file value.
  - *Implication:* If Cloudzyro's platform `SUPABASE_SERVICE_ROLE_KEY` is intentionally removed, or rotated to a non-JWT format, or wrapped in quotes (`"eyJ..."`, which does not start with `eyJ`), `.vault-runtime.env` silently overrides Cloudzyro's environment variable!
- **For all other keys:** `server.ts` sets `process.env[k] = v` only when `!process.env[k]`.
  - *Implication:* Any variable missing from Cloudzyro's dashboard (e.g., `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `POLYFORK_KEY`) is silently populated from the developer's local `.env` snapshot at build time.
- **Quote handling:** `server.ts` does not strip surrounding quotes when assigning `process.env[k] = v`. While `bolu-secret-vault.ts` strips quotes when deriving keys, `getAdminClient()` in [`bolu-auth.ts`](../../../src/lib/ai-assistant/bolu-auth.ts#L103) passes `process.env.SUPABASE_SERVICE_ROLE_KEY` directly to `createClient()` without quote stripping.

### 4.4 Temporary File Retention & Access Restrictions
- `OBSERVATION`: Checking `%TEMP%` during this audit confirmed `%TEMP%\cloudzyro-stage` **exists on disk** (`Test-Path "$env:TEMP\cloudzyro-stage"` returned `True`), retaining an extracted plaintext copy of `.vault-runtime.env` after packaging. `build-cloudzyro-backend-zip.cjs` deletes `stageDir` only at the *beginning* of the next run, never after `tar` finishes.
- `UNKNOWN`: File permissions (POSIX `chmod`) inside the deployed Cloudzyro container for `src/lib/ai-assistant/.vault-runtime.env` cannot be verified without container shell access.

---

## 5. Deployment Archive Security

- **Included files (`OBSERVATION`):** [`scripts/build-cloudzyro-backend-zip.cjs`](../../../scripts/build-cloudzyro-backend-zip.cjs) copies `package.backend.json` (as `package.json`), `server.ts`, `tsconfig.json`, and recursively copies **all** of `api/`, `src/`, and `public/`.
- **Excluded items:** `node_modules/`, `.git/`, `dist/`, `vite.config.js`, `index.html`, `bun.lock`, `android/`, and `supabase/` are excluded simply because only specific files/directories are copied.
- **Unexpected inclusions:** Because `copyDir('src', ...)` copies the entire `src/` tree without filtering, the archive includes all frontend React components (`src/components/`), pages (`src/pages/`), and the entire test suite (`src/tests/`), inflating the archive to ~6.75 MB.
- **Symlinks & sensitive paths (`OBSERVATION`):** Recursive scan of `src/`, `api/`, and `public/` found zero symlinks (`LinkType` empty) and no unexpected keystores/PEM files.
- **Reproducibility & stale artifacts:** Because `.env` is bundled from the packager's machine and `tar` embeds local timestamps, the archive is **not reproducible** across machines or between `.env` edits (e.g., if a developer has `.env.disposable` copied to `.env`, a production build could accidentally bundle disposable database credentials).

---

## 6. Cloudzyro Upload Security

- `OBSERVATION`: From repository scratch deployment scripts and Cloudzyro MCP integration patterns:
  - **Authentication:** Uses OAuth 2.0 bearer tokens stored locally in `C:\Users\DELL\.gemini\mcp-oauth-tokens.json`, refreshed via `https://console.cloudzyro.com/api/auth/oauth2/token` (`grant_type=refresh_token`).
  - **Upload mechanism:** Calls `get_upload_link` over HTTPS (`https://api.cloudzyro.com/mcp`) to obtain a single-use, 15-minute-expiring upload URL (`https://api.cloudzyro.com/upload/<token>`) and `upload_id`, then uploads `cloudzyro-server-only.zip` via HTTPS `PUT`.
  - **Transport security:** Both MCP control plane and upload endpoint use HTTPS.
  - **Exposure risk:** Because `cloudzyro-server-only.zip` contains `.vault-runtime.env` in plaintext, uploading the ZIP transmits all local `.env` secrets to Cloudzyro's upload storage and build/artifact retention system—not just Cloudzyro's encrypted runtime environment store.
- `UNKNOWN`: Cloudzyro's server-side retention policy for uploaded ZIP archives (`up_*` objects) and whether build logs are accessible only to workspace owners cannot be verified from the repository.

---

## 7. Secret Lifecycle Assessment

Tracing a representative secret (e.g., `SUPABASE_SERVICE_ROLE_KEY` or `BOLU_ENCRYPTION_KEY`, and encrypted AI provider keys in `app_ai_provider_connections`):

1. **Configuration:** Stored in local `.env` (for dev/packaging) and/or Cloudzyro environment settings; AI provider API keys are encrypted via AES-256-GCM in `bolu-secret-vault.ts` using `BOLU_ENCRYPTION_KEY` (`key_version = 2`) or HMAC-SHA256 of `SUPABASE_SERVICE_ROLE_KEY` with `VAULT_SALT_V1 = 'bourxe-bolu-vault-v1'` (`key_version = 1`).
2. **Archive Creation:** `build-cloudzyro-backend-zip.cjs` embeds `.env` verbatim as `.vault-runtime.env`.
3. **Upload & Deployment:** Transmitted over HTTPS `PUT` inside `cloudzyro-server-only.zip`.
4. **Runtime Loading:** `server.ts` loads `.vault-runtime.env` into `process.env` before importing route handlers.
5. **Provider Initialization:** `api/bolu-chat.ts` / `api/bolu-provider-config.ts` decrypts `app_ai_provider_connections` rows using `resolveDecryptionKey(key_version, process.env)`.
6. **Rotation / Revocation Risk (`OBSERVATION`):**
   - If `SUPABASE_SERVICE_ROLE_KEY` is rotated or revoked in Supabase/Cloudzyro, **any stale `.vault-runtime.env` inside an older archive or local `.env` can re-inject the revoked key** if Cloudzyro's env var is unset or quoted.
   - If `BOLU_ENCRYPTION_KEY` is rotated without re-encrypting `key_version = 2` rows in `app_ai_provider_connections`, decryption fails closed (`bolu-secret-vault.ts#L205-L211`).
   - If `TELEGRAM_BOT_TOKEN` or `DATABASE_URL` is rotated in `.env` on one developer's machine, stale values remain live in Cloudzyro until a new archive is packaged and deployed (if not overridden in Cloudzyro env settings).

---

## 8. Frontend/Backend Security Boundary

- **Frontend-exposed (`VITE_*`):** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_URL`, `VITE_GIT_REPO`, `VITE_SENTRY_DSN` are bundled into the Vite SPA.
- **Server-only:** `SUPABASE_SERVICE_ROLE_KEY`, `BOLU_ENCRYPTION_KEY`, `BOLU_PROVIDER_API_KEY`, `TELEGRAM_BOT_TOKEN`, `DATABASE_URL`, `POLYFORK_KEY`. None of these are prefixed with `VITE_`, so Vite will not inline them into the browser bundle (`OBSERVATION`).
- **Route Authentication (`OBSERVATION`):**
  - `api/bolu-provider-config.ts` and `api/ai-usage.ts` enforce `verifyPlatformAdmin(request)` (validates Supabase JWT + checks `profiles.role === 'admin'` or active `platform_operators` `owner` role).
  - `api/bolu-chat.ts`, `api/bolu-save.ts`, `api/upload-payment-attachment.ts`, and `api/edit-payment-caption.ts` validate the `Authorization: Bearer <token>` JWT via `supabase.auth.getUser(token)`.
  - `GET /`, `/health`, `/api/health` in `server.ts` are **unauthenticated** and expose diagnostic metadata (see Finding 2).
- **CORS vs Authentication:** Routes do **not** rely on CORS for authentication (all protected routes require a valid Supabase Bearer JWT). However, `getCorsHeaders(req)` reflects arbitrary `Origin` headers with `Access-Control-Allow-Credentials: true` (see Finding 3).

---

## 9. Documentation Discrepancies

Comparing [`docs/integrations/cloudzyro-deployment.md`](../../integrations/cloudzyro-deployment.md) and [`docs/integrations/persistent-bun-vps-deployment.md`](../../integrations/persistent-bun-vps-deployment.md) against the repository:

1. **Direct Contradiction on `.env` Packaging:** `persistent-bun-vps-deployment.md` (Section 3.1 & 3.3) instructs *"Do not include local environment files (`.env`) in the archive"*, whereas `scripts/build-cloudzyro-backend-zip.cjs` actively copies `.env` into `.vault-runtime.env`. `cloudzyro-deployment.md` accurately documents this behaviour and warns against it in Section 10, but `persistent-bun-vps-deployment.md` remains contradictory.
2. **Incorrect Hostname, Start Script, Port, and Dependency Pruning in Generic Guide:** `persistent-bun-vps-deployment.md` cites `bouxre-api.cloudzyro.app`, `"start": "bun run server.ts"`, `PORT=8080`, and removal of all UI libraries, whereas `server.ts` / `package.backend.json` use `bourxe-api.cloudzyro.app`, `"start": "bun run server"`, `PORT || 3000`, and retain packages such as `lucide-react` and `@capacitor/core`.
3. **Missing `.gitignore` Warning in `cloudzyro-deployment.md`:** `cloudzyro-deployment.md` warns not to commit `.vault-runtime.env`, but does not note that `.gitignore` currently lacks a `.vault-runtime.env` entry.
4. **Missing `/health` Exposure Warning:** `cloudzyro-deployment.md` Section 8.1 documents the `/health` JSON payload (`key_prefix`, `key_suffix`, `vault_salt`) as expected output without flagging that exposing partial key characters and cryptographic salts on an unauthenticated endpoint is a security weakness.

---

## 10. Findings Ranked by Severity

### Finding 1: Unfiltered Plaintext `.env` Bundled into Deployment Archive (`.vault-runtime.env`)
- **Severity:** **HIGH**
- **Evidence:** [`scripts/build-cloudzyro-backend-zip.cjs#L39-L43`](../../../scripts/build-cloudzyro-backend-zip.cjs#L39-L43), [`server.ts#L5-L34`](../../../server.ts#L5-L34).
- **Exploitability / Impact:** Any party with access to `cloudzyro-server-only.zip`, `%TEMP%\cloudzyro-stage`, Cloudzyro's upload storage, or container filesystem gains plaintext access to **all** local `.env` secrets—including `DATABASE_URL` and `POLYFORK_KEY` (which the backend does not even use), `SUPABASE_SERVICE_ROLE_KEY`, and `TELEGRAM_BOT_TOKEN`. Moreover, packaging from a developer's local `.env` risks deploying local/disposable credentials to production.
- **Preconditions:** Packaging executed on a machine with `.env` present; attacker or unauthorized operator accesses the ZIP artifact, temp directory, or Cloudzyro build artifact storage.
- **Recommended Remediation:** Remove `.env` copying from `build-cloudzyro-backend-zip.cjs` and configure `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `BOLU_ENCRYPTION_KEY`, `TELEGRAM_BOT_TOKEN`, and `TELEGRAM_GROUP_CHAT_ID` exclusively via Cloudzyro's platform environment variable settings. (If a temporary runtime fallback is ever needed, explicitly allowlist only `SUPABASE_SERVICE_ROLE_KEY` and never bundle `DATABASE_URL` or unrelated keys.)
- **Behaviour Change & Migration:** Eliminates `.vault-runtime.env` fallback; requires verifying that all required env vars are set in Cloudzyro's environment settings before deploying. No database migration required.

### Finding 2: Unauthenticated `/health` Endpoint Leaks Partial Credential Metadata and Vault Salt
- **Severity:** **HIGH**
- **Evidence:** [`server.ts#L73-L110`](../../../server.ts#L73-L110).
- **Exploitability / Impact:** Any unauthenticated internet client hitting `GET /`, `/health`, or `/api/health` receives `raw_key_len`, `clean_key_len`, `key_prefix` (5 chars), `key_suffix` (5 chars of the JWT signature of `SUPABASE_SERVICE_ROLE_KEY`), `has_bolu_key`, and `vault_salt` (`bourxe-bolu-vault-v1`). While 10 characters of a 219-character JWT do not allow immediate reconstruction, exposing key prefixes/suffixes, exact lengths, and the HMAC salt violates secret-hygiene principles and aids targeted attacks.
- **Preconditions:** Public network access to `https://bourxe-api.cloudzyro.app/health`.
- **Recommended Remediation:** Restrict `/health` to `{ status: 'ok', service: 'bouxre-ai-backend', uptime, timestamp }` and boolean readiness flags (`has_service_key: Boolean(...)`), removing `key_prefix`, `key_suffix`, `raw_key_len`, `clean_key_len`, and `vault_salt` from unauthenticated responses.
- **Behaviour Change & Migration:** Health checks continue returning `200 OK` with `status: 'ok'`; diagnostic scripts checking `key_prefix`/`vault_salt` would need to rely on authenticated admin endpoints instead. No database migration required.

### Finding 3: Arbitrary `Origin` Reflection with `Access-Control-Allow-Credentials: true`
- **Severity:** **MEDIUM**
- **Evidence:** [`server.ts#L36-L47`](../../../server.ts#L36-L47), [`api/bolu-provider-config.ts#L77-L88`](../../../api/bolu-provider-config.ts#L77-L88).
- **Exploitability / Impact:** Any external origin (`https://attacker.example`) receives `Access-Control-Allow-Origin: https://attacker.example` and `Access-Control-Allow-Credentials: true`. Although current routes authenticate via `Authorization: Bearer` headers rather than cookies (mitigating classic CSRF), reflecting arbitrary origins with credentials enabled is a security anti-pattern and would become directly exploitable if any cookie-based auth or session is ever added.
- **Preconditions:** Attacker lures an authenticated user to a malicious origin while cookie-based auth is used (or exploits future cookie-backed endpoints).
- **Recommended Remediation:** Replace arbitrary reflection with an explicit origin allowlist (`https://bigdrops-app.vercel.app`, `http://localhost`, `https://localhost`, `capacitor://localhost`, and local dev ports `http://localhost:5173`/`5000` or Vercel preview regex).
- **Behaviour Change & Migration:** Unrecognized origins will be rejected by browsers on cross-origin requests; ensure all legitimate Capacitor and Vercel preview origins are in the allowlist. No database migration required.

### Finding 4: `.vault-runtime.env` Not Covered by `.gitignore` and Persistent Staging Directory in `%TEMP%`
- **Severity:** **MEDIUM**
- **Evidence:** [`.gitignore#L14-L16`](../../../.gitignore#L14-L16), [`scripts/build-cloudzyro-backend-zip.cjs#L5-L8`](../../../scripts/build-cloudzyro-backend-zip.cjs#L5-L8), and `OBSERVATION` that `%TEMP%\cloudzyro-stage` persists on disk.
- **Exploitability / Impact:** `.gitignore` matches `.env` and `.env.*`, not `.vault-runtime.env`. If `.vault-runtime.env` is ever placed in the working tree, it can be accidentally committed to Git. Meanwhile, `%TEMP%\cloudzyro-stage` leaves plaintext `.env` secrets on the local filesystem indefinitely after packaging.
- **Preconditions:** Local packaging run or manual copy of `.vault-runtime.env` into the repo.
- **Recommended Remediation:** Add `*.vault-runtime.env` / `.vault-runtime.env` to `.gitignore`, and delete `stageDir` in a `finally` block at the end of `build-cloudzyro-backend-zip.cjs`.
- **Behaviour Change & Migration:** None to runtime; improves local hygiene.

### Finding 5: Unnecessary Inclusion of Frontend UI & Test Files in Server Archive
- **Severity:** **LOW**
- **Evidence:** [`scripts/build-cloudzyro-backend-zip.cjs#L35-L37`](../../../scripts/build-cloudzyro-backend-zip.cjs#L35-L37) (`copyDir('src', ...)`).
- **Exploitability / Impact:** Copies all React UI components, pages, and test suites into the Cloudzyro container, increasing attack surface, archive size (6.75 MB), and build time.
- **Preconditions:** Packaging script execution.
- **Recommended Remediation:** Restrict `src/` copying to backend-required subdirectories (`src/lib/`, `src/domain/`, `src/supabase/`, `src/types/`, etc.) verified via `tsc --noEmit`.
- **Behaviour Change & Migration:** None if all backend imports are preserved; verify with `bun run typecheck` and `bun test src/tests/ai-assistant/server.test.ts`.

### Finding 6: Contradictory Instructions Between Generic and Cloudzyro Deployment Guides
- **Severity:** **LOW** (Documentation)
- **Evidence:** [`docs/integrations/persistent-bun-vps-deployment.md`](../../integrations/persistent-bun-vps-deployment.md) vs [`docs/integrations/cloudzyro-deployment.md`](../../integrations/cloudzyro-deployment.md).
- **Exploitability / Impact:** Developers following `persistent-bun-vps-deployment.md` may misconfigure ports (`8080` vs `3000`), hostnames (`bouxre` vs `bourxe`), or misunderstand why `.env` is bundled.
- **Recommended Remediation:** Update `persistent-bun-vps-deployment.md` to cross-reference `cloudzyro-deployment.md` for Cloudzyro-specific workflows and align port/script examples.

---

## 11. Remediation Recommendations

### Mandatory Before Next Production Deployment
1. **Verify Cloudzyro Platform Environment Variables & Eliminate `.env` Bundling:** Confirm `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `BOLU_ENCRYPTION_KEY`, `TELEGRAM_BOT_TOKEN`, and `TELEGRAM_GROUP_CHAT_ID` are configured directly in Cloudzyro's environment settings, then remove `.env` -> `.vault-runtime.env` copying from `build-cloudzyro-backend-zip.cjs` and `initializeEnvironment()` override logic from `server.ts`.
2. **Sanitize `/health` Diagnostics:** Remove `key_prefix`, `key_suffix`, `raw_key_len`, `clean_key_len`, and `vault_salt` from unauthenticated `/`, `/health`, and `/api/health` responses in `server.ts`.
3. **Clean Up Staging Artifacts & Harden `.gitignore`:** Delete `%TEMP%\cloudzyro-stage` after packaging completes and add `.vault-runtime.env` to `.gitignore`.

### Optional Architectural Improvements
1. **Enforce CORS Origin Allowlist:** Replace arbitrary `Origin` reflection in `server.ts` and `api/bolu-provider-config.ts` with an explicit allowlist covering Vercel production/preview URLs and Capacitor origins.
2. **Trim Server Archive Scope:** Copy only backend-required `src/` directories rather than the entire `src/` tree.
3. **Reconcile Generic Guide:** Add a deprecation/cross-reference banner to `docs/integrations/persistent-bun-vps-deployment.md` pointing to `docs/integrations/cloudzyro-deployment.md`.

---

## 12. Unknowns and Verification Limitations

- **Cloudzyro Platform Storage & Log Access (`UNKNOWN`):** Cloudzyro's internal retention of uploaded `up_*` ZIP archives, encryption-at-rest for platform environment variables, and dashboard log access controls could not be verified under read-only constraints without accessing Cloudzyro infrastructure.
- **Live Cloudzyro Env Var State (`UNKNOWN`):** Because Cloudzyro production settings were not accessed, it is unknown whether `BOLU_ENCRYPTION_KEY` or `SUPABASE_SERVICE_ROLE_KEY` in Cloudzyro's live environment currently depend on `.vault-runtime.env` fallback. (Prior `/health` diagnostics recorded in `docs/reports/` showed `has_bolu_key: false` and `has_service_key: true`.)
- **Container File Permissions (`UNKNOWN`):** Runtime POSIX permissions on `.vault-runtime.env` inside the Cloudzyro container could not be inspected.

---

## 13. Final Readiness Verdict

**Is the current Cloudzyro deployment and secret-management implementation safe to continue using, and what must be corrected before the next production deployment?**

**No — it is not safe to continue using as-is for future production deployments without targeted remediation.** While runtime route authentication (`Bearer` JWT + `verifyPlatformAdmin`) and AES-256-GCM credential encryption (`bolu-secret-vault.ts`) are sound, the current packaging script bundles the developer's entire local `.env` (including unrelated `DATABASE_URL` and `POLYFORK_KEY` credentials) in plaintext into the upload ZIP, leaves plaintext secrets in `%TEMP%\cloudzyro-stage`, and exposes `SUPABASE_SERVICE_ROLE_KEY` prefix/suffix characters and `vault_salt` on the unauthenticated `/health` endpoint.

Before the next production deployment:
1. Ensure all required backend environment variables are configured directly in Cloudzyro's platform environment settings, and **remove `.env` -> `.vault-runtime.env` bundling** from `scripts/build-cloudzyro-backend-zip.cjs`.
2. **Remove `key_prefix`, `key_suffix`, `raw_key_len`, `clean_key_len`, and `vault_salt`** from the unauthenticated `/health` endpoint in `server.ts`.
3. **Clean up `%TEMP%\cloudzyro-stage`** and add `.vault-runtime.env` to `.gitignore`.
