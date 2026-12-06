# Cloudzyro Deployment and Connection Guide
Connect Codex
Takes about a minute.

1
In a terminal, add Cloudzyro to Codex:

codex mcp add cloudzyro --url https://api.cloudzyro.com/mcp
Copycommand
The Codex app and IDE extension share these settings. You can also add it there: open Settings, then MCP servers, then Add server, choose Streamable HTTP and paste the address.

2
Then sign in:

codex mcp login cloudzyro
Copycommand
Your browser opens (in the app or extension, select Authenticate). Sign in to Cloudzyro in your browser, choose this workspace and select Allow.

3
Open Codex in your site's folder and ask:

Put this site online with Cloudzyro.Connect Other AI tools
Takes about a minute.

1
Add Cloudzyro as a remote MCP server.

Any AI tool that can use remote MCP servers with sign-in can deploy to Cloudzyro. In its MCP settings, add a server using Streamable HTTP (sometimes just called HTTP) with this address:

https://api.cloudzyro.com/mcp
Copyaddress
2
Sign in when your tool asks.

There are no keys to copy. Sign in to Cloudzyro in your browser, choose this workspace and select Allow.

3
Then ask it:

Put this site online with Cloudzyro.
Copyprompt
AI tools sometimes rename their settings. If a step doesn't match what you see, add the same address in your tool's MCP settings and sign in when it asks. Still stuck? Email support@cloudzyro.com.
This document is the repository-specific operational reference for deploying, configuring, verifying, and maintaining the BIGDROPS / BOUXRE persistent Bun backend on Cloudzyro, and connecting it to the Vercel-hosted frontend and Capacitor Android client.

> **Evidence Classification:**
> - **OBSERVATION:** Verified directly from repository source files, configuration, scripts, or test suites.
> - **REFERENCE:** Verified from Cloudzyro platform documentation or Cloudzyro MCP tool contracts.
> - **UNKNOWN:** Platform internals or dashboard UI labels that cannot be independently verified from the repository or public documentation.

---

## 1. Purpose and Scope

BOUXRE (retaining `bigdrops` / `bigdrops-app` package and Android identifiers) separates its static frontend from its persistent backend:

- **Frontend:** React 19 + Vite 7 Single Page Application (SPA) hosted on Vercel (`https://bigdrops-app.vercel.app`) and packaged for Android via Capacitor 8 (`com.bigdrops.app`).
- **Backend:** Persistent Bun HTTP server (`server.ts`) hosted on Cloudzyro (`https://bourxe-api.cloudzyro.app`, site name `bourxe-api`, site ID `stf5d978b3bea505c3`).
- **Database:** Hosted Supabase PostgreSQL (`xqlpekpkbszpdgtuwybh` for production; `svrpqsdagtgtclnrlmbm` for disposable verification). See [`supabase/database-workflow.md`](../../supabase/database-workflow.md).

The existing generic guide ([`docs/integrations/persistent-bun-vps-deployment.md`](./persistent-bun-vps-deployment.md)) describes a platform-agnostic sanitized-archive pattern. This guide documents the **actual Cloudzyro integration** implemented in this repository.

---

## 2. Existing Deployment Architecture

### 2.1 High-Level Request Flow

```text
Browser (Vercel SPA: https://bigdrops-app.vercel.app)
  │  VITE_API_URL=https://bourxe-api.cloudzyro.app
  │  Authorization: Bearer <supabase-access-token>
  ▼
Cloudzyro Persistent Bun Container (server.ts)
  │  Listens on Number(process.env.PORT) || 3000
  │  Dynamic CORS echo + credentials: true
  ├── /health, /api/health, /        -> Generic HTTP liveness JSON
  ├── /api/bolu-chat                 -> SSE streaming AI chat (api/bolu-chat.ts)
  ├── /api/bolu-save                 -> Gate 2 document persistence (api/bolu-save.ts)
  ├── /api/bolu-provider-config      -> Encrypted AI provider & routing management
  ├── /api/ai-usage                  -> Platform-admin AI usage ledger
  ├── /api/upload-payment-attachment -> Payment proof upload + Telegram relay
  └── /api/edit-payment-caption      -> Void payment Telegram caption update
```

### 2.2 Cloudzyro-Specific Details

The generic guide describes the shared archive and runtime policy. These Cloudzyro-specific values remain:

| Topic | Generic Guide | Cloudzyro Implementation |
| :--- | :--- | :--- |
| **Backend Hostname** | Uses a generic example only. | The repository's Cloudzyro URL is `https://bourxe-api.cloudzyro.app`. |
| **Start Script** | Uses the backend manifest start command. | `package.backend.json` defines `"start": "bun run server"` and `"server": "bun server.ts"`. |
| **Port** | The generic Docker example sets its own port. | Cloudzyro supplies `PORT`; `server.ts` defaults to `3000` when it is absent. |

---

## 3. Cloudzyro Service Configuration

### 3.1 Site Identity and Plan

- `OBSERVATION`: The live Cloudzyro site for the BOUXRE backend is:
  - **Site Name:** `bourxe-api`
  - **Site ID:** `stf5d978b3bea505c3`
  - **Public URL:** `https://bourxe-api.cloudzyro.app`
  - **Console URL:** `https://console.cloudzyro.com/bigdrops/sites/stf5d978b3bea505c3`
- `REFERENCE`: Cloudzyro supports deployments via AI tooling (Model Context Protocol), Git repositories, or ZIP/folder uploads, automatically assigning an `https://*.cloudzyro.app` endpoint.
- `UNKNOWN`: Exact Cloudzyro dashboard menu labels, resource allocation sliders (RAM/CPU), and buildpack selection UI controls cannot be verified without accessing the live Cloudzyro web console.

### 3.2 Runtime Detection for Persistent Bun

- `OBSERVATION`: The root `package.json` contains `vite`, `react`, and `@vitejs/plugin-react`, and the repo root contains `vite.config.js` and `index.html`.
- `OBSERVATION`: To prevent Cloudzyro's auto-detection from classifying the project as a static Vite SPA, deployments use a staged server-only archive built by [`scripts/build-cloudzyro-backend-zip.cjs`](../../scripts/build-cloudzyro-backend-zip.cjs) with [`package.backend.json`](../../package.backend.json) copied as `package.json`.
- `OBSERVATION`: `server.ts` exports a Bun-compatible HTTP server object (`export default { port, fetch(req) { return router(req) } }`) and uses `"start": "bun run server"` -> `"server": "bun server.ts"`.

---

## 4. Backend Deployment Procedure

### 4.1 Packaging the Server Archive

`OBSERVATION`: Backend deployment packages are built exclusively by [`scripts/build-cloudzyro-backend-zip.cjs`](../../scripts/build-cloudzyro-backend-zip.cjs).

Run the packaging script from the repository root:

```bash
bun scripts/build-cloudzyro-backend-zip.cjs
```

What the script does:
1. Validates the repository root, required `api/`, `src/`, and `public/` directories, and required root files with filesystem metadata checks. It rejects symlinked roots and non-regular or symlinked explicit root files before creating or replacing staging.
2. Clears and recreates `%TEMP%\cloudzyro-stage` (default `C:\Users\DELL\AppData\Local\Temp\cloudzyro-stage`).
3. Copies `package.backend.json` to the stage root as `package.json`.
4. Copies `server.ts` and regular `tsconfig.json` (if present) to the stage root.
5. Recursively copies `api/`, `src/`, and `public/` into the stage directory. It skips basenames beginning with `.env` (case-insensitively), vault-runtime environment filenames, and symbolic links. It copies regular files only; unsupported entry types are excluded.
6. Archives the stage directory using `tar -a -cf` into `%TEMP%\cloudzyro-server-only.zip`.
7. Removes the staging directory after packaging success or a failure during staging/archive creation. Unsafe or missing inputs fail during preflight before staging is touched, so an existing stage is left unchanged.

### 4.2 Archive Structure and Exclusions

The resulting `cloudzyro-server-only.zip` contains:

```text
cloudzyro-server-only.zip
├── package.json          (copied from package.backend.json)
├── server.ts             (Bun HTTP router & CORS entry point)
├── tsconfig.json         (TypeScript path alias @/* -> ./src/*)
├── api/                  (Route handlers + api/tsconfig.json)
├── src/                  (Shared domain, AI assistant, and Supabase libraries)
└── public/               (Static public assets if present)
```

Excluded from the archive: all basenames beginning with `.env` (case-insensitively), all filenames ending in `.vault-runtime.env`, recursive symbolic links, `node_modules/`, `.git/`, `dist/`, `vite.config.js`, `index.html`, `bun.lock`, `android/`, and `supabase/`. A symlinked selected root or explicit root file stops packaging with an error; it is not followed. Filename inspection cannot detect secret content embedded in an ordinary regular file under another name.

To inspect the generated ZIP without displaying file contents, list its entries with `tar -tf` (for example, `tar -tf "$env:TEMP\cloudzyro-server-only.zip"` in PowerShell). Check names and archive metadata only. Do not print or extract environment files or credential contents. A filename listing can confirm exclusions by name; it cannot prove that a benign-named regular file contains no secret data.

### 4.3 Pre-Packaging Verification

Before packaging, run typechecking (never run `bun run build` on the 4 GB RAM host):

```bash
bun run audit:load
bun run typecheck
bun test src/tests/ai-assistant/server.test.ts
```

### 4.4 Uploading and Deploying via Cloudzyro MCP / Upload API

`REFERENCE` / `OBSERVATION`: Cloudzyro deployments are performed through the Cloudzyro MCP server (`https://api.cloudzyro.com/mcp`) using OAuth bearer authentication:

1. **Obtain an upload link:** Call the MCP tool `get_upload_link` with `{ "site": "bourxe-api" }`. This returns a single-use `upload_id` (valid for 15 minutes) and an upload URL (`https://api.cloudzyro.com/upload/<token>`).
2. **Upload the ZIP archive:** Send an HTTP `PUT` request with `Content-Type: application/zip` and the raw bytes of `cloudzyro-server-only.zip` to the upload URL. Cloudzyro responds with `200 OK` (`Received <size>`).
3. **Trigger deployment:** Call the MCP tool `deploy_upload` with:
   ```json
   {
     "site": "bourxe-api",
     "upload_id": "<up_...>",
     "message": "Concise description of backend changes"
   }
   ```
4. **Poll deployment status:** Call the MCP tool `get_deployment` with `{ "site": "bourxe-api", "version": <N> }` until status transitions through `Waiting to start` -> `Building` -> `Starting` -> `Live now`.

> **OAuth Token Refresh:** `OBSERVATION`: If the MCP OAuth token in `C:\Users\DELL\.gemini\mcp-oauth-tokens.json` is expired, refresh it against `https://console.cloudzyro.com/api/auth/oauth2/token` using `grant_type=refresh_token`, `refresh_token`, and `client_id` before calling `https://api.cloudzyro.com/mcp`.

`UNKNOWN`: Whether Cloudzyro executes `bun install` with or without `--frozen-lockfile` internally when `bun.lock` is omitted cannot be inspected from the repository, though omitting `bun.lock` has succeeded in prior builds.

---

## 5. Environment Variables

### 5.1 Environment Variable Matrix

`OBSERVATION`: Based on `.env.example`, `server.ts`, `api/*.ts`, `src/supabase.ts`, and `src/lib/ai-assistant/`:

| Variable | Where Configured | Browser-Exposed? | Purpose |
| :--- | :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | Vercel + Cloudzyro | **Yes** (bundled in SPA) | Supabase project URL. Used as fallback for `SUPABASE_URL` on backend. |
| `VITE_SUPABASE_ANON_KEY` | Vercel + Cloudzyro | **Yes** (bundled in SPA) | Supabase public anon key. Used by `api/bolu-chat.ts` and `api/bolu-save.ts` for user-scoped RLS clients. |
| `VITE_API_URL` | Vercel | **Yes** (bundled in SPA) | Public Cloudzyro backend base URL (`https://bourxe-api.cloudzyro.app`). |
| `VITE_GIT_REPO` | Vercel | **Yes** | GitHub remote URL for Android release update checks. |
| `VITE_SENTRY_DSN` | Vercel | **Yes** | Optional Sentry frontend DSN. |
| `SUPABASE_URL` | Cloudzyro (Backend) | **No** | Authoritative Supabase URL for server-side handlers (`bolu-auth.ts`, `api/*.ts`). |
| `SUPABASE_SERVICE_ROLE_KEY` | Cloudzyro (Backend) | **NEVER** | Bypasses RLS for platform-admin operations and legacy v1 vault key derivation. |
| `BOLU_ENCRYPTION_KEY` | Cloudzyro (Backend) | **NEVER** | Dedicated AES-256-GCM master key (64-char hex or 32-byte base64) for `key_version` 2 AI provider credentials. |
| `BOLU_PROVIDER_API_KEY` | Cloudzyro (Backend, optional) | **NEVER** | Env-level fallback API key if no DB provider connection is configured. |
| `BOLU_PROVIDER_NAME` | Cloudzyro (Backend, optional) | **No** | Env-level fallback provider name (e.g., `openrouter`, `amd`). |
| `BOLU_PROVIDER_BASE_URL` | Cloudzyro (Backend, optional) | **No** | Env-level fallback base URL. |
| `BOLU_PROVIDER_MODEL` | Cloudzyro (Backend, optional) | **No** | Env-level fallback model ID. |
| `BOLU_PROVIDER_TIMEOUT_MS` | Cloudzyro (Backend, optional) | **No** | Env-level fallback request timeout in ms. |
| `BOLU_PROVIDER_MODE` | Cloudzyro (Backend, optional) | **No** | Set to `mock` only for deterministic testing. |
| `TELEGRAM_BOT_TOKEN` | Cloudzyro (Backend) | **NEVER** | Used by `api/upload-payment-attachment.ts` and `api/edit-payment-caption.ts`. |
| `TELEGRAM_GROUP_CHAT_ID` | Cloudzyro (Backend) | **No** | Target Telegram chat ID for payment proof attachments. |
| `PORT` | Cloudzyro Platform | **No** | HTTP port injected by Cloudzyro. `server.ts` defaults to `3000` if unset. |
| `NODE_ENV` | Cloudzyro Platform | **No** | Set to `production` in production environments (`api/bolu-chat.ts` checks `NODE_ENV === 'production'`). The current live value is unverified. |

### 5.2 Startup Environment Loading and Redeployment

`OBSERVATION`: `initializeEnvironment()` in [`server.ts`](../../server.ts) loads the repository-root `.env` only when `NODE_ENV` is exactly `development`. A missing, empty, malformed, or differently cased value does not enable `.env` loading. Existing process variables remain authoritative, and matching outer quotes are removed from local `.env` values. `.vault-runtime.env` is never loaded.

The local repository command `bun run start` invokes the root `server` script, which sets `NODE_ENV=development` through `cross-env` for Windows compatibility. The Cloudzyro archive uses [`package.backend.json`](../../package.backend.json): its production `server` command remains `bun server.ts` and does not set development mode. Production must not receive `NODE_ENV=development`. When `NODE_ENV` is missing or has any other value, the server does not load `.env`; runtime values must be supplied by the host.

Configure the Bolu backend variables through Cloudzyro's platform environment settings: `SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. Do not copy values from a local `.env` file into the archive. The service-role key must remain compatible with existing `key_version` 1 encrypted provider records; do not rotate or replace it without an authorized compatibility plan. If production contains `key_version` 2 provider records, the matching `BOLU_ENCRYPTION_KEY` must also be available to the running service. The production distribution of key versions and the effective live environment are not established by this guide or by dashboard configuration alone.

`UNKNOWN`: This repository guide does not verify Cloudzyro's live `NODE_ENV` value or runtime environment.

Because `initializeEnvironment()` runs once at process boot (and Vercel inlines `VITE_*` variables at build time):
- Changing any `VITE_*` variable requires a **Vercel frontend rebuild/redeploy**.
- Changing backend environment variables on Cloudzyro requires a **service restart or redeployment** of the Cloudzyro container.

---

## 6. Domain and Networking

### 6.1 Hostname, HTTPS, and Port Binding

- `OBSERVATION`: The Cloudzyro service is served at `https://bourxe-api.cloudzyro.app`.
- `REFERENCE`: Cloudzyro automatically terminates HTTPS/SSL for `*.cloudzyro.app` domains and routes external traffic to the container port.
- `OBSERVATION`: `server.ts` reads `const port = Number(process.env.PORT) || 3000` and exports `{ port, fetch(req) { return router(req) } }` for Bun's native HTTP server.

### 6.2 CORS and Origin Configuration

`OBSERVATION`: `getCorsHeaders(req)` in [`server.ts`](../../server.ts) implements dynamic origin reflection:

```ts
const origin = req?.headers.get('origin') || 'https://bigdrops-app.vercel.app'
return {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With, X-Bolu-Source',
  'Access-Control-Expose-Headers': 'X-Bolu-Source, Content-Length, X-Bolu-Connection-Id, X-Bolu-Model, X-Bolu-Fallback',
  'Access-Control-Max-Age': '86400',
  'Vary': 'Origin',
}
```

- **Why dynamic origin reflection is required:** Frontend requests send `credentials: 'include'` and `Authorization: Bearer <token>`. Browsers reject `Access-Control-Allow-Origin: *` when credentials are included.
- **Supported Origins:**
  - Web SPA: `https://bigdrops-app.vercel.app` (and preview/local dev origins)
  - Capacitor Android/iOS WebView: `http://localhost`, `https://localhost`, `capacitor://localhost` (verified in [`src/tests/ai-assistant/server.test.ts`](../../src/tests/ai-assistant/server.test.ts)).
- **Preflight Handling:** `OPTIONS` requests return `204 No Content` with the CORS headers directly in `router()`.

---

## 7. Vercel Integration

### 7.1 Frontend Routing Configuration

`OBSERVATION`: [`vercel.json`](../../vercel.json) configures the Vercel project with:
- `"git": { "deploymentEnabled": false }` (deployments are triggered manually/externally rather than automatically on every git push).
- Route rewrites mapping `/api/(.*)` -> `/api/$1` and all other paths `/(.*)` -> `/index.html`.

When `VITE_API_URL` is set on Vercel (to `https://bourxe-api.cloudzyro.app`), the frontend bypasses Vercel's `/api/*` rewrite and calls Cloudzyro directly.

### 7.2 Frontend Call Sites Using `VITE_API_URL`

`OBSERVATION`: The frontend reads `import.meta.env.VITE_API_URL` (stripping trailing slashes) in four locations:

1. [`src/lib/ai-assistant/bolu-transport.ts`](../../src/lib/ai-assistant/bolu-transport.ts): Calls `${apiBase}/api/bolu-chat` for streaming AI chat.
2. [`src/lib/ai-assistant/hooks/useBoluThread.ts`](../../src/lib/ai-assistant/hooks/useBoluThread.ts): Calls `${apiUrl}/api/bolu-save` for Gate 2 server-side document persistence (falls back to client tenant executor on `404` or when `VITE_API_URL` is unset).
3. [`src/pages/settings/bolu-provider/api.ts`](../../src/pages/settings/bolu-provider/api.ts): `getApiBaseUrl()` uses `VITE_API_URL` when set, or falls back to `DEFAULT_NATIVE_API_URL = 'https://bourxe-api.cloudzyro.app'` when running on native Capacitor (`isNativePlatform()`). Calls `/api/bolu-provider-config` and `/api/ai-usage`.
4. [`src/modules/invoices/services/paymentService.ts`](../../src/modules/invoices/services/paymentService.ts): Calls `${import.meta.env.VITE_API_URL || ""}/api/upload-payment-attachment` and `/api/edit-payment-caption`.

### 7.3 Verifying Frontend-to-Backend Routing

1. Open the deployed Vercel app in a browser and open **DevTools -> Network**.
2. Trigger a Bolu chat message or open **Settings -> Bolu Provider**.
3. Confirm the request URL targets `https://bourxe-api.cloudzyro.app/api/...` (not `https://bigdrops-app.vercel.app/api/...`) and carries `Authorization: Bearer <jwt>`.
4. Confirm response headers include `Access-Control-Allow-Origin: https://bigdrops-app.vercel.app` and `X-Bolu-Model` / `X-Bolu-Connection-Id` (for `/api/bolu-chat`).

---

## 8. Deployment Verification

### 8.1 Health Check

`server.ts` serves generic liveness responses on `/`, `/health`, and `/api/health`:

```bash
curl -i https://bourxe-api.cloudzyro.app/health
```

Expected `200 OK` JSON response shape:

```json
{
  "status": "ok",
  "service": "bouxre-ai-backend",
  "uptime": 113.5,
  "timestamp": "2026-11-23T07:57:52.187Z"
}
```

Verify:
- `status === "ok"` and `service === "bouxre-ai-backend"`.
- `uptime` is a number and `timestamp` is an ISO timestamp.

This public response confirms only that the HTTP service responds. It does not prove vault decryption, provider availability, or successful inference. Those require separate authorized checks.

### 8.2 CORS Preflight Check

Verify CORS reflection for both Vercel and Capacitor Android origins:

```bash
curl -i -X OPTIONS https://bourxe-api.cloudzyro.app/api/bolu-chat \
  -H "Origin: https://bigdrops-app.vercel.app"

curl -i -X OPTIONS https://bourxe-api.cloudzyro.app/api/bolu-provider-config \
  -H "Origin: https://localhost"
```

Expected: `HTTP/1.1 204 No Content` with matching `Access-Control-Allow-Origin` and `Access-Control-Allow-Credentials: true`.

### 8.3 Authenticated Route Reachability

Unauthenticated requests to protected routes must return `401 Unauthorized` (proving the route loaded and auth middleware ran, rather than returning `404` or `500 Module Import Failed`):

```bash
curl -i -X POST https://bourxe-api.cloudzyro.app/api/bolu-save
```

---

## 9. Maintenance and Troubleshooting

| Symptom | Likely Cause | Diagnostic & Remediation Steps |
| :--- | :--- | :--- |
| **Build fails looking for `/dist` (Static SPA detected)** | `vite` or `vite.config.js` leaked into the upload archive, or the wrong `package.json` was used. | Rebuild with `bun scripts/build-cloudzyro-backend-zip.cjs`. Verify `package.json` inside `cloudzyro-server-only.zip` matches `package.backend.json`. |
| **Dependency install failure on Cloudzyro** | Stale or mismatched `bun.lock` included in archive. | Confirm `bun.lock` is excluded from `cloudzyro-server-only.zip` so Cloudzyro resolves only backend dependencies from `package.json`. |
| **HTTP `503 Service Unavailable` or timeout on first request** | Free-tier Cloudzyro container sleeping after inactivity, or container still starting after deploy. | Poll `get_deployment` until `Live now`. Retry `/health` after container wake-up, or configure external uptime pings to `/health`. |
| **HTTP `500 Module Import Failed` on `/api/*`** | Missing file or broken relative import in `api/` or `src/`. | Run `bun run typecheck` and `bun test src/tests/ai-assistant/server.test.ts` locally, then rebuild and redeploy the ZIP. |
| **Vault decryption errors (`authentication tag` failure)** | `SUPABASE_SERVICE_ROLE_KEY` or `BOLU_ENCRYPTION_KEY` does not match the stored `key_version`. | The public health response does not report credential presence or vault details. Review the authorized host configuration and use a separate approved vault/provider check. |
| **CORS errors in browser or Android WebView** | `Origin` blocked or `VITE_API_URL` unset/misspelled. | Test `OPTIONS` preflight with `curl`. Verify `VITE_API_URL=https://bourxe-api.cloudzyro.app` on Vercel (with no trailing slash) and redeploy Vercel. |
| **Vercel frontend works, Bolu/payments fail** | Cloudzyro backend is down or sleeping while Vercel static SPA remains online. | Probe `https://bourxe-api.cloudzyro.app/health`. Vercel SPA continues serving UI independently of Cloudzyro uptime. |
| **Port binding failure** | Server hardcoded to a port other than `process.env.PORT`. | Verify `server.ts` retains `const port = Number(process.env.PORT) || 3000`. |
| **Updating backend code** | Code changes in `server.ts`, `api/`, or `src/lib/ai-assistant/`. | Run `bun run typecheck` and rebuild the local archive with `bun scripts/build-cloudzyro-backend-zip.cjs`. Deployment actions require separate authorization. |

`UNKNOWN`: Specific Cloudzyro console log-streaming UI paths and container restart buttons cannot be verified without accessing the live Cloudzyro web dashboard. When using MCP, `get_deployment` reports deployment status and console URLs (`https://console.cloudzyro.com/bigdrops/sites/stf5d978b3bea505c3/deploys/<deploy_id>`).

---

## 10. Security Considerations

1. **Never Expose Server Secrets to Vercel `VITE_*` Variables:** `SUPABASE_SERVICE_ROLE_KEY`, `BOLU_ENCRYPTION_KEY`, `BOLU_PROVIDER_API_KEY`, and `TELEGRAM_BOT_TOKEN` must never be prefixed with `VITE_`, as Vite inlines all `VITE_*` variables into the public browser bundle.
2. **Local environment files:** `OBSERVATION`: The Cloudzyro packaging script excludes all basenames beginning with `.env`, vault-runtime environment filenames, and symbolic links. It does not copy `.env` into the archive. Runtime code loads `.env` only for exact `NODE_ENV=development`; the Cloudzyro backend manifest does not set that value. The live Cloudzyro `NODE_ENV` and environment remain unverified by this guide.
3. **Vault Key Versioning:** `src/lib/ai-assistant/bolu-secret-vault.ts` supports `key_version` 1 (HMAC-SHA256 from `SUPABASE_SERVICE_ROLE_KEY` with salt `bourxe-bolu-vault-v1`) and `key_version` 2 (dedicated `BOLU_ENCRYPTION_KEY`). Rotating these keys without re-encrypting `app_ai_provider_connections` renders stored provider keys unreadable.
4. **Platform Admin Authorization:** `/api/bolu-provider-config` and `/api/ai-usage` enforce `verifyPlatformAdmin(request)` so workspace owners/members cannot read global AI infrastructure keys or cross-tenant usage ledgers.

---

## 11. Relevant Repository Files and References

| File | Role |
| :--- | :--- |
| [`server.ts`](../../server.ts) | Persistent Bun HTTP router, CORS handler, environment loader, and generic health responses. |
| [`package.backend.json`](../../package.backend.json) | Sanitized backend manifest copied as `package.json` for Cloudzyro builds. |
| [`scripts/build-cloudzyro-backend-zip.cjs`](../../scripts/build-cloudzyro-backend-zip.cjs) | Stages and packages `cloudzyro-server-only.zip`. |
| [`api/bolu-chat.ts`](../../api/bolu-chat.ts) | Streaming SSE AI chat endpoint. |
| [`api/bolu-save.ts`](../../api/bolu-save.ts) | Gate 2 authenticated document persistence endpoint. |
| [`api/bolu-provider-config.ts`](../../api/bolu-provider-config.ts) | Platform-admin AI provider & routing configuration endpoint. |
| [`api/ai-usage.ts`](../../api/ai-usage.ts) | Platform-admin AI usage ledger endpoint. |
| [`api/upload-payment-attachment.ts`](../../api/upload-payment-attachment.ts) | Payment proof upload and Telegram forwarding endpoint. |
| [`api/edit-payment-caption.ts`](../../api/edit-payment-caption.ts) | Void payment Telegram caption update endpoint. |
| [`src/lib/ai-assistant/bolu-secret-vault.ts`](../../src/lib/ai-assistant/bolu-secret-vault.ts) | AES-256-GCM encryption and `key_version` 1/2 master key derivation. |
| [`src/pages/settings/bolu-provider/api.ts`](../../src/pages/settings/bolu-provider/api.ts) | Frontend API base URL resolution (`VITE_API_URL` + Capacitor fallback). |
| [`src/lib/ai-assistant/bolu-transport.ts`](../../src/lib/ai-assistant/bolu-transport.ts) | Frontend SSE transport calling `${VITE_API_URL}/api/bolu-chat`. |
| [`vercel.json`](../../vercel.json) | Vercel SPA routing and `deploymentEnabled: false` configuration. |
| [`src/tests/ai-assistant/server.test.ts`](../../src/tests/ai-assistant/server.test.ts) | Unit tests for `server.ts` routing, CORS, Capacitor origins, and `/health`. |
| [`docs/integrations/persistent-bun-vps-deployment.md`](./persistent-bun-vps-deployment.md) | Generic PaaS/VPS sanitized-archive architecture guide. |
| [`supabase/database-workflow.md`](../../supabase/database-workflow.md) | Companion operational guide for Supabase CLI and migrations. |
