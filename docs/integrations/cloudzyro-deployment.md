# Cloudzyro Deployment and Connection Guide

This document is the operational reference for the BOUXRE persistent Bun backend on Cloudzyro. It covers service configuration, deployment, verification, and maintenance. It also covers the connection to the Vercel frontend and the Capacitor Android client.

Bolu is the BOUXRE AI assistant. Its server side runs on this backend, in the `api/bolu-*` endpoints. If the backend stops, Bolu chat, AI provider configuration, AI usage reporting, and payment attachment upload stop with it. Treat this document as the authority for that service.

> **Evidence Classification:**
> - **OBSERVATION:** Verified directly from repository source files, configuration, scripts, or test suites.
> - **REFERENCE:** Verified from Cloudzyro platform documentation or Cloudzyro MCP tool contracts.
> - **UNKNOWN:** Platform internals or dashboard UI labels that cannot be independently verified from the repository or public documentation.

**Identifier note:** `bourxe-api`, `bourxe-api.cloudzyro.app`, `bouxre-ai-backend`, `bigdrops`, `bigdrops-app`, and `com.bigdrops.app` are literal deployed identifiers. Use the exact spelling in configuration, scripts, and checks.

---

## 1. Purpose and Scope

BOUXRE keeps the legacy `bigdrops` / `bigdrops-app` package and Android identifiers. The application separates the static frontend from the persistent backend:

- **Frontend:** React 19 + Vite 7 Single Page Application (SPA). Vercel hosts it at `https://bigdrops-app.vercel.app`. Capacitor 8 packages it for Android as `com.bigdrops.app`.
- **Backend:** Persistent Bun HTTP server (`server.ts`). Cloudzyro hosts it at `https://bourxe-api.cloudzyro.app`. The site name is `bourxe-api` and the site ID is `stf5d978b3bea505c3`.
- **Database:** Hosted Supabase PostgreSQL. Production uses project `xqlpekpkbszpdgtuwybh`. Disposable verification uses project `svrpqsdagtgtclnrlmbm`. See [`supabase/database-workflow.md`](../../supabase/database-workflow.md).

The generic guide ([`docs/integrations/persistent-bun-vps-deployment.md`](./persistent-bun-vps-deployment.md)) describes a platform-agnostic sanitized-archive pattern. This guide documents the Cloudzyro integration that the repository actually uses.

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

The generic guide describes the shared archive and runtime policy. These values are specific to Cloudzyro:

| Topic | Generic Guide | Cloudzyro Implementation |
| :--- | :--- | :--- |
| **Backend Hostname** | Uses a generic example only. | The repository uses `https://bourxe-api.cloudzyro.app`. |
| **Start Script** | Uses the backend manifest start command. | `package.backend.json` defines `"start": "bun run server"` and `"server": "bun server.ts"`. |
| **Port** | The generic Docker example sets its own port. | Cloudzyro supplies `PORT`. `server.ts` uses `3000` when `PORT` is absent. |

---

## 3. Cloudzyro Service Configuration

### 3.1 Site Identity and Plan

- `OBSERVATION`: The live Cloudzyro site for the BOUXRE backend has these values:
  - **Site Name:** `bourxe-api`
  - **Site ID:** `stf5d978b3bea505c3`
  - **Public URL:** `https://bourxe-api.cloudzyro.app`
  - **Console URL:** `https://console.cloudzyro.com/bigdrops/sites/stf5d978b3bea505c3`
- `REFERENCE`: Cloudzyro accepts deployments from AI tooling (Model Context Protocol), Git repositories, and ZIP or folder uploads. It assigns an `https://*.cloudzyro.app` endpoint automatically.
- `UNKNOWN`: Exact Cloudzyro dashboard menu labels, resource allocation sliders for RAM and CPU, and buildpack selection controls. This guide cannot verify them without access to the live Cloudzyro console.

### 3.2 Runtime Detection for Persistent Bun

- `OBSERVATION`: The root `package.json` contains `vite`, `react`, and `@vitejs/plugin-react`. The repository root also contains `vite.config.js` and `index.html`.
- `OBSERVATION`: These files can make Cloudzyro auto-detection classify the project as a static Vite SPA. To prevent that result, deployments use a staged server-only archive. [`scripts/build-cloudzyro-backend-zip.cjs`](../../scripts/build-cloudzyro-backend-zip.cjs) builds the archive. It copies [`package.backend.json`](../../package.backend.json) as `package.json`.
- `OBSERVATION`: `server.ts` exports a Bun-compatible HTTP server object: `export default { port, fetch(req) { return router(req) } }`. The start chain is `"start": "bun run server"` -> `"server": "bun server.ts"`.

---

## 4. Backend Deployment Procedure

### 4.1 Packaging the Server Archive

`OBSERVATION`: Only [`scripts/build-cloudzyro-backend-zip.cjs`](../../scripts/build-cloudzyro-backend-zip.cjs) builds the backend deployment package.

Run the packaging script from the repository root:

```bash
bun scripts/build-cloudzyro-backend-zip.cjs
```

The script does these steps:

1. It validates the repository root, the required `api/`, `src/`, and `public/` directories, and the required root files with filesystem metadata checks. It rejects symlinked roots and non-regular or symlinked explicit root files. These checks run before it creates or replaces the staging directory.
2. It clears and recreates `%TEMP%\cloudzyro-stage`. The default path is `C:\Users\DELL\AppData\Local\Temp\cloudzyro-stage`.
3. It copies `package.backend.json` to the stage root as `package.json`.
4. It copies `server.ts` and a regular `tsconfig.json` (when present) to the stage root.
5. It copies `api/`, `src/`, and `public/` into the stage directory recursively. It skips basenames that begin with `.env` (case-insensitive), vault-runtime environment filenames, and symbolic links. It copies regular files only and excludes unsupported entry types. [Section 4.2](#42-archive-structure-and-exclusions) holds the full exclusion list.
6. It archives the stage directory into `%TEMP%\cloudzyro-server-only.zip` with `tar -a -cf`.
7. It removes the staging directory after success and after a failure during staging or archive creation. Preflight failures occur before the script touches staging, so an existing stage stays unchanged.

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

The archive excludes these items:

- Every basename that begins with `.env`, in any letter case.
- Every filename that ends in `.vault-runtime.env`.
- All symbolic links, followed recursively.
- `node_modules/`, `.git/`, `dist/`, and `android/`.
- `vite.config.js`, `index.html`, and `bun.lock`.
- `supabase/`.

A symlinked selected root or explicit root file stops packaging with an error. The script does not follow the link. Filename inspection cannot detect secret content that an ordinary regular file holds under another name.

To inspect the generated ZIP without displaying file contents, list its entries with `tar -tf`. In PowerShell, use `tar -tf "$env:TEMP\cloudzyro-server-only.zip"`. Check names and archive metadata only. Do not print or extract environment files or credential contents. A filename listing can confirm exclusions by name. It cannot prove that a benign-named regular file holds no secret data.

### 4.3 Pre-Packaging Verification

Run typechecking before packaging. Never run `bun run build` on the 4 GB RAM host.

```bash
bun run audit:load
bun run typecheck
bun test src/tests/ai-assistant/server.test.ts
```

### 4.4 Deploying via Cloudzyro MCP

Use the repository deploy script for the standard workflow:

```bash
bun run cloudzyro:deploy -- --dry-run
bun run cloudzyro:deploy
```

`OBSERVATION`: `scripts/cloudzyro-deploy.cjs` runs typecheck, Bolu server tests, archive build, archive inspection, token check, upload, deploy, polling, and health verification. It stops at the first failure. The dry run performs steps 1-6 and sends nothing. The script refuses an expired token; refresh or reconnect as described in section 4.5.

When MCP tools are available in the session and you need to deploy by hand, use these steps. Use the exact `Upload ID` value from `get_upload_link`, not the token in the upload URL.

1. **Connect once:** the MCP server is `https://api.cloudzyro.com/mcp`. The first connection opens a browser sign-in. Approve it once; the token is stored and reused.
2. **Refresh if expired:** reconnect the MCP server in your AI tool, or refresh with the OAuth endpoint in section 4.5. Do not edit token files by hand. Freebuff Desktop reads its MCP servers from `C:\Users\DELL\.agents\mcp.json`, where `cloudzyro` is registered as `{ "type": "http", "url": "https://api.cloudzyro.com/mcp" }`; restart Freebuff to pick up a change.
3. **Upload:** call `get_upload_link` with `{ "site": "bourxe-api" }`. It returns an upload URL and text with `Upload ID: <up_...>`. Upload the ZIP to the URL with `PUT` and `Content-Type: application/zip`.
4. **Deploy:** call `deploy_upload` with `{ "site": "bourxe-api", "upload_id": "<up_...>", "message": "<short change summary>" }`. Use the explicit `up_...` ID. Do not use the token from `https://api.cloudzyro.com/upload/<token>` as the upload ID.
5. **Confirm:** if `deploy_upload` does not return a version, call `get_deployment` with `{ "site": "bourxe-api" }` to read the latest version. Then poll `get_deployment` with `{ "site": "bourxe-api", "version": <N> }` until the status is `Live now`. Confirm the new version is live and the previous version is not.
6. **Verify:** check `https://bourxe-api.cloudzyro.app/health` returns `200` with `status: "ok"`.

The start command comes from the `start` script in the uploaded `package.json` (`bun run server`). It is not set in the console.

### 4.5 Uploading and Deploying via Cloudzyro MCP / Upload API

`REFERENCE` / `OBSERVATION`: Cloudzyro deployments use the Cloudzyro MCP server at `https://api.cloudzyro.com/mcp` with OAuth bearer authentication. Follow these steps:

1. **Obtain an upload link:** Call the MCP tool `get_upload_link` with `{ "site": "bourxe-api" }`. The response contains a single-use upload URL (`https://api.cloudzyro.com/upload/<token>`) and an explicit `Upload ID: up_...` value (valid for 15 minutes). Use the `up_...` value for `deploy_upload`. The `<token>` in the upload URL is not the upload ID.
2. **Upload the ZIP archive:** Send an HTTP `PUT` request to the upload URL. Use `Content-Type: application/zip` and the raw bytes of `cloudzyro-server-only.zip`. Cloudzyro answers `200 OK` with `Received <size>`.
3. **Trigger deployment:** Call the MCP tool `deploy_upload` with:

   ```json
   {
     "site": "bourxe-api",
     "upload_id": "<up_...>",
     "message": "Concise description of backend changes"
   }
   ```

4. **Poll deployment status:** Call the MCP tool `get_deployment` with `{ "site": "bourxe-api", "version": <N> }`. Repeat the call until the status moves through `Waiting to start` -> `Building` -> `Starting` -> `Live now`.

> **OAuth Token Refresh:** `OBSERVATION`: The MCP OAuth token is in `C:\Users\DELL\.gemini\mcp-oauth-tokens.json`. If the token is expired, either reconnect the Cloudzyro MCP server or refresh it against `https://console.cloudzyro.com/api/auth/oauth2/token` before you call `https://api.cloudzyro.com/mcp`. Use `grant_type=refresh_token` with the `refresh_token` and `client_id` values. Do not edit token files by hand. The deploy script refuses an expired token with this same instruction.

`UNKNOWN`: This guide cannot inspect whether Cloudzyro runs `bun install` with or without `--frozen-lockfile` when `bun.lock` is absent. Prior builds succeeded with `bun.lock` omitted.

### 4.6 Redeploy triggers

`OBSERVATION`: Cloudzyro runs the archive with `bun server.ts` (see [`package.backend.json`](../../package.backend.json)), so the server entry points are `server.ts` and the `api/*.ts` handlers it routes to. The import graph below was traced on **2026-12-08** at commit `3678950dbd1ca3fc7cca450ec700aef5a46cdbc7`.

**Rule:** a change to any file reachable from the entry points requires a Cloudzyro redeploy. A change to a client-only file (one that is not reachable) does not.

**Entry points:** `server.ts`, `api/bolu-chat.ts`, `api/bolu-save.ts`, `api/bolu-approve.ts`, `api/bolu-provider-config.ts`, `api/ai-usage.ts`, `api/upload-payment-attachment.ts`, `api/edit-payment-caption.ts`.

**Reachable set:** 123 files. Each line is `file | import chain from the entry point` - the shortest path found by a breadth-first trace of every relative and `@/` import (`@/` is `src/`); package imports are not followed.

```text
api/ai-usage.ts | api/ai-usage.ts
api/bolu-approve.ts | api/bolu-approve.ts
api/bolu-chat.ts | api/bolu-chat.ts
api/bolu-provider-config.ts | api/bolu-provider-config.ts
api/bolu-save.ts | api/bolu-save.ts
api/edit-payment-caption.ts | api/edit-payment-caption.ts
api/upload-payment-attachment.ts | api/upload-payment-attachment.ts
server.ts | server.ts
src/assets/pdf-fonts/Caveat-Bold.woff | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/components/pdf/industryAdapter.ts > src/lib/pdfDesignPreset.ts > src/lib/pdfFillableFonts.ts > src/assets/pdf-fonts/Caveat-Bold.woff
src/assets/pdf-fonts/Caveat-Regular.woff | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/components/pdf/industryAdapter.ts > src/lib/pdfDesignPreset.ts > src/lib/pdfFillableFonts.ts > src/assets/pdf-fonts/Caveat-Regular.woff
src/components/pdf/core/richText.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/components/pdf/core/richText.ts
src/components/pdf/industryAdapter.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/components/pdf/industryAdapter.ts
src/components/pdf/table.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/components/pdf/table.ts
src/components/pdf/types.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/components/pdf/types.ts
src/components/quotation/exportQuotationCsv.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/components/quotation/exportQuotationCsv.ts
src/domain/audit/auditTypes.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/cps/audit.ts > src/domain/audit/auditTypes.ts
src/domain/cps/audit.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/cps/audit.ts
src/domain/cps/auditDiff.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/cps/audit.ts > src/domain/cps/auditDiff.ts
src/domain/cps/lineage.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/cps/lineage.ts
src/domain/cps/lineageStore.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/cps/lineageStore.ts
src/domain/cps/types.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/cps/audit.ts > src/domain/cps/auditDiff.ts > src/domain/cps/types.ts
src/domain/document/amountInWords.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/domain/invoice/projections/index.ts > src/domain/invoice/projections/financialProjection.ts > src/domain/document/amountInWords.ts
src/domain/document/pdfSummaryLabels.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/domain/invoice/projections/index.ts > src/domain/invoice/projections/financialProjection.ts > src/domain/document/pdfSummaryLabels.ts
src/domain/documentConversion.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/documentConversion.ts
src/domain/documentMedia.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/index.ts > src/domain/invoice/normalize.ts > src/domain/documentMedia.ts
src/domain/documentNumbering.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/documentNumbering.ts
src/domain/financial/resolveFinancialColumns.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/quotation/index.ts > src/domain/quotation/normalize.ts > src/domain/financial/resolveFinancialColumns.ts
src/domain/import/promptGenerator.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/index.ts > src/domain/invoice/importAdapter.ts > src/domain/import/promptGenerator.ts
src/domain/import/types.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/index.ts > src/domain/invoice/importAdapter.ts > src/domain/import/types.ts
src/domain/invoice/additionalFields.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/index.ts > src/domain/invoice/additionalFields.ts
src/domain/invoice/advanceChildFlow.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/advanceChildFlow.ts
src/domain/invoice/advanceConfig.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/index.ts > src/domain/invoice/advanceConfig.ts
src/domain/invoice/advanceMetadata.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/advanceMetadata.ts
src/domain/invoice/advanceSummary.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/domain/invoice/projections/index.ts > src/domain/invoice/projections/financialProjection.ts > src/domain/invoice/advanceSummary.ts
src/domain/invoice/calculations.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/index.ts > src/domain/invoice/calculations.ts
src/domain/invoice/columns.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/index.ts > src/domain/invoice/columns.ts
src/domain/invoice/factories.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/index.ts > src/domain/invoice/factories.ts
src/domain/invoice/financialState.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/domain/invoice/projections/index.ts > src/domain/invoice/projections/financialProjection.ts > src/domain/invoice/financialState.ts
src/domain/invoice/importAdapter.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/index.ts > src/domain/invoice/importAdapter.ts
src/domain/invoice/index.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/index.ts
src/domain/invoice/normalize.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/index.ts > src/domain/invoice/normalize.ts
src/domain/invoice/previewModel.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts
src/domain/invoice/projections/contentProjection.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/domain/invoice/projections/index.ts > src/domain/invoice/projections/contentProjection.ts
src/domain/invoice/projections/financialProjection.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/domain/invoice/projections/index.ts > src/domain/invoice/projections/financialProjection.ts
src/domain/invoice/projections/index.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/domain/invoice/projections/index.ts
src/domain/invoice/projections/lineItemResolvers.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/components/pdf/industryAdapter.ts > src/domain/invoice/projections/lineItemResolvers.ts
src/domain/invoice/projections/partyProjection.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/domain/invoice/projections/index.ts > src/domain/invoice/projections/partyProjection.ts
src/domain/invoice/renderTypes.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/domain/invoice/renderTypes.ts
src/domain/invoice/types.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/index.ts > src/domain/invoice/types.ts
src/domain/pdf/resolver/commercial/purchaseOrderPreparedContract.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/components/pdf/industryAdapter.ts > src/domain/pdf/resolver/commercial/purchaseOrderPreparedContract.ts
src/domain/prefixConstants.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/prefixConstants.ts
src/domain/quotation/importAdapter.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/quotation/index.ts > src/domain/quotation/importAdapter.ts
src/domain/quotation/index.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/quotation/index.ts
src/domain/quotation/normalize.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/quotation/index.ts > src/domain/quotation/normalize.ts
src/domain/quotation/types.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/quotation/index.ts > src/domain/quotation/types.ts
src/domain/search/types.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-data.ts > src/modules/search/documentSearchService.ts > src/domain/search/types.ts
src/domain/table-document/types.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/cps/lineage.ts > src/domain/table-document/types.ts
src/domain/tenant/companyIdentity.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/hooks/useSettings.js > src/lib/tenant/contexts.tsx > src/domain/tenant/tenantCreation.ts > src/domain/tenant/companyIdentity.ts
src/domain/tenant/tenantCreation.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/hooks/useSettings.js > src/lib/tenant/contexts.tsx > src/domain/tenant/tenantCreation.ts
src/domain/tenant/tenantGate.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/hooks/useSettings.js > src/lib/tenant/contexts.tsx > src/domain/tenant/tenantGate.ts
src/hooks/useSafeAsyncTask.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/hooks/useSettings.js > src/hooks/useSafeAsyncTask.ts
src/hooks/useSettings.js | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/hooks/useSettings.js
src/lib/ai-assistant/bolu-approval-token.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-approval-token.ts
src/lib/ai-assistant/bolu-audit.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/lib/ai-assistant/bolu-audit.ts
src/lib/ai-assistant/bolu-auth.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-auth.ts
src/lib/ai-assistant/bolu-capabilities.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-capabilities.ts
src/lib/ai-assistant/bolu-commercial-derivation.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-formatting.ts > src/lib/ai-assistant/bolu-runtime.ts > src/lib/ai-assistant/bolu-proposal-engine.ts > src/lib/ai-assistant/bolu-commercial-derivation.ts
src/lib/ai-assistant/bolu-commercial-language.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-commercial-language.ts
src/lib/ai-assistant/bolu-commercial-state.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-operations.ts > src/lib/ai-assistant/bolu-commercial-state.ts
src/lib/ai-assistant/bolu-context.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-capabilities.ts > src/lib/ai-assistant/bolu-context.ts
src/lib/ai-assistant/bolu-data.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-data.ts
src/lib/ai-assistant/bolu-document-ops.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/lib/ai-assistant/bolu-document-ops.ts
src/lib/ai-assistant/bolu-document-service.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts
src/lib/ai-assistant/bolu-formatting.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-formatting.ts
src/lib/ai-assistant/bolu-intelligence.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/lib/ai-assistant/bolu-intelligence.ts
src/lib/ai-assistant/bolu-mock-provider.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-mock-provider.ts
src/lib/ai-assistant/bolu-operations.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-operations.ts
src/lib/ai-assistant/bolu-presentation.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/lib/ai-assistant/bolu-presentation.ts
src/lib/ai-assistant/bolu-prompt.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts
src/lib/ai-assistant/bolu-proposal-engine.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-formatting.ts > src/lib/ai-assistant/bolu-runtime.ts > src/lib/ai-assistant/bolu-proposal-engine.ts
src/lib/ai-assistant/bolu-proposal-integrity.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-proposal-integrity.ts
src/lib/ai-assistant/bolu-provider.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-provider.ts
src/lib/ai-assistant/bolu-reducer.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-formatting.ts > src/lib/ai-assistant/bolu-runtime.ts > src/lib/ai-assistant/bolu-reducer.ts
src/lib/ai-assistant/bolu-runtime.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-formatting.ts > src/lib/ai-assistant/bolu-runtime.ts
src/lib/ai-assistant/bolu-secret-vault.ts | api/bolu-provider-config.ts > src/lib/ai-assistant/bolu-secret-vault.ts
src/lib/ai-assistant/bolu-task-ownership.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-formatting.ts > src/lib/ai-assistant/bolu-runtime.ts > src/lib/ai-assistant/bolu-proposal-engine.ts > src/lib/ai-assistant/bolu-task-ownership.ts
src/lib/ai-assistant/bolu-transport-errors.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-formatting.ts > src/lib/ai-assistant/bolu-runtime.ts > src/lib/ai-assistant/bolu-transport.ts > src/lib/ai-assistant/bolu-transport-errors.ts
src/lib/ai-assistant/bolu-transport.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-formatting.ts > src/lib/ai-assistant/bolu-runtime.ts > src/lib/ai-assistant/bolu-transport.ts
src/lib/ai-assistant/bolu-usage-ledger.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-usage-ledger.ts
src/lib/ai-assistant/connection-vault.ts | api/bolu-provider-config.ts > src/lib/ai-assistant/connection-vault.ts
src/lib/ai-assistant/openrouter-pricing.ts | api/bolu-chat.ts > src/lib/ai-assistant/routing/bolu-alternative-discovery.ts > src/lib/ai-assistant/openrouter-pricing.ts
src/lib/ai-assistant/protocol.ts | api/bolu-chat.ts > src/lib/ai-assistant/provider-adapters.ts > src/lib/ai-assistant/protocol.ts
src/lib/ai-assistant/provider-adapters.ts | api/bolu-chat.ts > src/lib/ai-assistant/provider-adapters.ts
src/lib/ai-assistant/provider-catalog.ts | api/bolu-provider-config.ts > src/lib/ai-assistant/provider-catalog.ts
src/lib/ai-assistant/provider-security.ts | api/bolu-provider-config.ts > src/lib/ai-assistant/provider-security.ts
src/lib/ai-assistant/routing/bolu-account-pool.ts | api/bolu-chat.ts > src/lib/ai-assistant/routing/bolu-account-pool.ts
src/lib/ai-assistant/routing/bolu-alternative-discovery.ts | api/bolu-chat.ts > src/lib/ai-assistant/routing/bolu-alternative-discovery.ts
src/lib/ai-assistant/routing/bolu-balance-sync.ts | api/bolu-provider-config.ts > src/lib/ai-assistant/routing/bolu-balance-sync.ts
src/lib/ai-assistant/routing/bolu-error-classifier.ts | api/bolu-chat.ts > src/lib/ai-assistant/routing/bolu-error-classifier.ts
src/lib/ai-assistant/routing/bolu-policy-router.ts | api/bolu-chat.ts > src/lib/ai-assistant/routing/bolu-policy-router.ts
src/lib/ai-assistant/routing/bolu-provider-catalog.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-provider.ts > src/lib/ai-assistant/routing/bolu-provider-catalog.ts
src/lib/attachmentTypes.ts | api/edit-payment-caption.ts > src/lib/attachmentTypes.ts
src/lib/audit.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/lib/audit.ts
src/lib/Calculations.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/lib/Calculations.ts
src/lib/commercialRichText.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-operations.ts > src/lib/commercialRichText.ts
src/lib/formatters/money.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/lib/formatters/money.ts
src/lib/formatters/pdfCurrency.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/components/pdf/industryAdapter.ts > src/lib/formatters/pdfCurrency.ts
src/lib/json/safeParseJson.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/domain/invoice/advanceMetadata.ts > src/lib/json/safeParseJson.ts
src/lib/native/capacitor.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/components/quotation/exportQuotationCsv.ts > src/lib/native/fileDownload.ts > src/lib/native/capacitor.ts
src/lib/native/fileDownload.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/components/quotation/exportQuotationCsv.ts > src/lib/native/fileDownload.ts
src/lib/pdfDesignPreset.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/components/pdf/industryAdapter.ts > src/lib/pdfDesignPreset.ts
src/lib/pdfFillableFonts.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/components/pdf/industryAdapter.ts > src/lib/pdfDesignPreset.ts > src/lib/pdfFillableFonts.ts
src/lib/pdfSharedFonts.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/domain/invoice/previewModel.ts > src/components/pdf/industryAdapter.ts > src/lib/pdfDesignPreset.ts > src/lib/pdfSharedFonts.ts
src/lib/tenant/contexts.tsx | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/hooks/useSettings.js > src/lib/tenant/contexts.tsx
src/lib/tenant/entityContext.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/hooks/useSettings.js > src/lib/tenant/contexts.tsx > src/lib/tenant/entityContext.ts
src/lib/tenant/settingsCache.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/hooks/useSettings.js > src/lib/tenant/settingsCache.ts
src/lib/tenantClient.ts | api/bolu-save.ts > src/lib/tenantClient.ts
src/lib/withUniqueRetry.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/lib/withUniqueRetry.ts
src/modules/invoices/services/telegramService.ts | api/upload-payment-attachment.ts > src/modules/invoices/services/telegramService.ts
src/modules/search/documentSearchService.ts | api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-data.ts > src/modules/search/documentSearchService.ts
src/pages/view-quotation-actions.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts
src/supabase.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/hooks/useSettings.js > src/supabase.ts
src/utils/csvDocumentSummary.ts | api/bolu-save.ts > src/lib/ai-assistant/bolu-document-service.ts > src/pages/view-quotation-actions.ts > src/components/quotation/exportQuotationCsv.ts > src/utils/csvDocumentSummary.ts
```

**Client-only files in the current worktree (no Cloudzyro redeploy):**

- `src/components/ai-assistant/chat/BoluChatWorkspace.tsx`, `assistant-chat-thread.tsx`, `assistant-model-negotiation.tsx`
- `src/components/app/AppShell.tsx`, `src/components/ui/toaster.tsx`, `src/components/ui/pagination.tsx`
- `src/context/DocumentQueryContext.tsx`, `src/lib/designLabPreviews.ts`
- `src/lib/ai-assistant/hooks/useBoluConversations.ts`, `src/lib/ai-assistant/hooks/useBoluThread.ts`
- `src/lib/ai-assistant/bolu-auto-switch.ts`, `src/lib/ai-assistant/bolu-send-queue.ts`, `src/lib/ai-assistant/bolu-generation.ts`
- `src/pages/settings/SystemLogPager.tsx`, `src/pages/DocumentPeekLab.tsx`, `src/components/design-lab/document-peek-lab/`
- Tests: `src/tests/ai-assistant/bolu-capabilities.test.js`, `src/tests/ai-assistant/bolu-auto-switch-bound.test.ts`
- Tooling/config/docs (not imported by the server): `opencode.json`, `build_file.py`, `write_file.js`, `.perch/mcp.json.bak`, `.peek-lab-harness/`, `.sidebar-lab-harness/`, `docs/reports/`

**Operator checklist:**

1. Before each deploy, run the import trace from the entry points above (or diff against the list in this section) and check `git status --short`.
2. If any reachable file changed since the last archive build, redeploy Cloudzyro (section 4.4/4.5).
3. If only client-only files changed, no Cloudzyro redeploy is needed; ship the frontend through Vercel instead.

---

## 5. Environment Variables

### 5.1 Environment Variable Matrix

`OBSERVATION`: This matrix comes from `.env.example`, `server.ts`, `api/*.ts`, `src/supabase.ts`, and `src/lib/ai-assistant/`.

| Variable | Where Configured | Browser-Exposed? | Purpose |
| :--- | :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | Vercel + Cloudzyro | **Yes** (bundled in SPA) | Supabase project URL. The backend uses it as the fallback for `SUPABASE_URL`. |
| `VITE_SUPABASE_ANON_KEY` | Vercel + Cloudzyro | **Yes** (bundled in SPA) | Supabase public anon key. `api/bolu-chat.ts` and `api/bolu-save.ts` use it for user-scoped RLS clients. |
| `VITE_API_URL` | Vercel | **Yes** (bundled in SPA) | Public Cloudzyro backend base URL (`https://bourxe-api.cloudzyro.app`). |
| `VITE_GIT_REPO` | Vercel | **Yes** | GitHub remote URL for Android release update checks. |
| `VITE_SENTRY_DSN` | Vercel | **Yes** | Optional Sentry frontend DSN. |
| `SUPABASE_URL` | Cloudzyro (Backend) | **No** | Authoritative Supabase URL for server-side handlers (`bolu-auth.ts`, `api/*.ts`). |
| `SUPABASE_SERVICE_ROLE_KEY` | Cloudzyro (Backend) | **NEVER** | Bypasses RLS for platform-admin operations and legacy v1 vault key derivation. |
| `BOLU_ENCRYPTION_KEY` | Cloudzyro (Backend) | **NEVER** | Dedicated AES-256-GCM master key (64-char hex or 32-byte base64) for `key_version` 2 AI provider credentials. |
| `BOLU_PROVIDER_API_KEY` | Cloudzyro (Backend, optional) | **NEVER** | Env-level fallback API key when the database holds no provider connection. |
| `BOLU_PROVIDER_NAME` | Cloudzyro (Backend, optional) | **No** | Env-level fallback provider name (for example `openrouter` or `amd`). |
| `BOLU_PROVIDER_BASE_URL` | Cloudzyro (Backend, optional) | **No** | Env-level fallback base URL. |
| `BOLU_PROVIDER_MODEL` | Cloudzyro (Backend, optional) | **No** | Env-level fallback model ID. |
| `BOLU_PROVIDER_TIMEOUT_MS` | Cloudzyro (Backend, optional) | **No** | Env-level fallback request timeout in milliseconds. |
| `BOLU_PROVIDER_MODE` | Cloudzyro (Backend, optional) | **No** | Set the value `mock` only for deterministic testing. |
| `TELEGRAM_BOT_TOKEN` | Cloudzyro (Backend) | **NEVER** | `api/upload-payment-attachment.ts` and `api/edit-payment-caption.ts` use it. |
| `TELEGRAM_GROUP_CHAT_ID` | Cloudzyro (Backend) | **No** | Target Telegram chat ID for payment proof attachments. |
| `PORT` | Cloudzyro Platform | **No** | HTTP port that Cloudzyro injects. `server.ts` uses `3000` when the value is absent. |
| `NODE_ENV` | Cloudzyro Platform | **No** | Set to `production` in production environments. `api/bolu-chat.ts` checks for `production`. The current live value is unverified. |

### 5.2 Startup Environment Loading and Redeployment

`OBSERVATION`: `initializeEnvironment()` in [`server.ts`](../../server.ts) loads the repository-root `.env` only when `NODE_ENV` is exactly `development`. A missing, empty, malformed, or differently cased value does not enable `.env` loading. Existing process variables stay authoritative. The function removes matching outer quotes from local `.env` values. The server never loads `.vault-runtime.env`.

The local command `bun run start` invokes the root `server` script. That script sets `NODE_ENV=development` through `cross-env` for Windows compatibility. The Cloudzyro archive uses [`package.backend.json`](../../package.backend.json). Its production `server` command stays `bun server.ts` and does not set development mode. Do not give production the value `NODE_ENV=development`. When `NODE_ENV` is missing or has any other value, the server does not load `.env`, so the host must supply the runtime values.

Set the Bolu backend variables in the Cloudzyro platform environment settings: `SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. Do not copy values from a local `.env` file into the archive.

The service-role key must stay compatible with existing `key_version` 1 encrypted provider records. Do not rotate or replace it without an authorized compatibility plan. If production holds `key_version` 2 provider records, the running service also needs the matching `BOLU_ENCRYPTION_KEY`. This guide and the dashboard configuration alone do not establish the production distribution of key versions or the effective live environment.

`UNKNOWN`: This guide does not verify the live Cloudzyro `NODE_ENV` value or runtime environment.

`initializeEnvironment()` runs once at process boot. Vercel inlines `VITE_*` variables at build time. For these reasons:

- A change to any `VITE_*` variable needs a Vercel frontend rebuild and redeploy.
- A change to a backend environment variable on Cloudzyro needs a service restart or redeployment of the Cloudzyro container.

---

## 6. Domain and Networking

### 6.1 Hostname, HTTPS, and Port Binding

- `OBSERVATION`: Cloudzyro serves the service at `https://bourxe-api.cloudzyro.app`.
- `REFERENCE`: Cloudzyro terminates HTTPS/SSL for `*.cloudzyro.app` domains automatically. It routes external traffic to the container port.
- `OBSERVATION`: `server.ts` reads `const port = Number(process.env.PORT) || 3000`. It exports `{ port, fetch(req) { return router(req) } }` for the native Bun HTTP server.

### 6.2 CORS and Origin Configuration

`OBSERVATION`: `getCorsHeaders(req)` in [`server.ts`](../../server.ts) reflects the request origin dynamically:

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

- **Why the frontend needs dynamic origin reflection:** Frontend requests send `credentials: 'include'` and `Authorization: Bearer <token>`. Browsers reject `Access-Control-Allow-Origin: *` when a request includes credentials.
- **Supported Origins:**
  - Web SPA: `https://bigdrops-app.vercel.app`, plus preview and local development origins.
  - Capacitor Android/iOS WebView: `http://localhost`, `https://localhost`, and `capacitor://localhost`. [`src/tests/ai-assistant/server.test.ts`](../../src/tests/ai-assistant/server.test.ts) verifies these origins.
- **Preflight Handling:** `router()` answers `OPTIONS` requests with `204 No Content` and the CORS headers.

---

## 7. Vercel Integration

### 7.1 Frontend Routing Configuration

`OBSERVATION`: [`vercel.json`](../../vercel.json) configures the Vercel project with these settings:

- `"git": { "deploymentEnabled": false }`. Deployments start manually or externally, not on every git push.
- Route rewrites that map `/api/(.*)` to `/api/$1` and all other paths `/(.*)` to `/index.html`.

When `VITE_API_URL` is set on Vercel to `https://bourxe-api.cloudzyro.app`, the frontend bypasses the Vercel `/api/*` rewrite and calls Cloudzyro directly.

### 7.2 Frontend Call Sites Using `VITE_API_URL`

`OBSERVATION`: The frontend reads `import.meta.env.VITE_API_URL` and strips trailing slashes. Four locations use the value:

1. [`src/lib/ai-assistant/bolu-transport.ts`](../../src/lib/ai-assistant/bolu-transport.ts) calls `${apiBase}/api/bolu-chat` for streaming AI chat.
2. [`src/lib/ai-assistant/hooks/useBoluThread.ts`](../../src/lib/ai-assistant/hooks/useBoluThread.ts) calls `${apiUrl}/api/bolu-save` for Gate 2 server-side document persistence. It falls back to the client tenant executor on `404`, or when `VITE_API_URL` is unset.
3. [`src/pages/settings/bolu-provider/api.ts`](../../src/pages/settings/bolu-provider/api.ts): `getApiBaseUrl()` uses `VITE_API_URL` when set. On native Capacitor (`isNativePlatform()`), it falls back to `DEFAULT_NATIVE_API_URL = 'https://bourxe-api.cloudzyro.app'`. The page calls `/api/bolu-provider-config` and `/api/ai-usage`.
4. [`src/modules/invoices/services/paymentService.ts`](../../src/modules/invoices/services/paymentService.ts) calls `${import.meta.env.VITE_API_URL || ""}/api/upload-payment-attachment` and `/api/edit-payment-caption`.

### 7.3 Verifying Frontend-to-Backend Routing

1. Open the deployed Vercel app in a browser and open **DevTools -> Network**.
2. Send a Bolu chat message, or open **Settings -> Bolu Provider**.
3. Confirm that the request URL targets `https://bourxe-api.cloudzyro.app/api/...` and not `https://bigdrops-app.vercel.app/api/...`. Confirm that the request carries `Authorization: Bearer <jwt>`.
4. Confirm that the response headers include `Access-Control-Allow-Origin: https://bigdrops-app.vercel.app`. For `/api/bolu-chat`, also confirm `X-Bolu-Model` and `X-Bolu-Connection-Id`.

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

Check these values:

- `status === "ok"` and `service === "bouxre-ai-backend"`.
- `uptime` is a number and `timestamp` is an ISO timestamp.

This public response confirms only that the HTTP service responds. It does not prove vault decryption, provider availability, or successful inference. Those checks need separate authorization.

### 8.2 CORS Preflight Check

Verify CORS reflection for the Vercel origin and the Capacitor Android origin:

```bash
curl -i -X OPTIONS https://bourxe-api.cloudzyro.app/api/bolu-chat \
  -H "Origin: https://bigdrops-app.vercel.app"

curl -i -X OPTIONS https://bourxe-api.cloudzyro.app/api/bolu-provider-config \
  -H "Origin: https://localhost"
```

Expected result: `HTTP/1.1 204 No Content` with a matching `Access-Control-Allow-Origin` and `Access-Control-Allow-Credentials: true`.

### 8.3 Authenticated Route Reachability

An unauthenticated request to a protected route must return `401 Unauthorized`. That response proves that the route loaded and that the auth middleware ran. A `404` or `500 Module Import Failed` response does not.

```bash
curl -i -X POST https://bourxe-api.cloudzyro.app/api/bolu-save
```

---

## 9. Maintenance and Troubleshooting

| Symptom | Likely Cause | Diagnostic & Remediation Steps |
| :--- | :--- | :--- |
| **`deploy_upload` rejects the upload ID** | The caller used the upload URL token instead of the explicit `Upload ID: up_...` value. | Call `get_upload_link` again. Read the `Upload ID: up_...` line from the response, then call `deploy_upload` with that exact value. The deploy script now reads this line. Do not use the last path segment of the upload URL. |
| **Deployment status does not appear after `deploy_upload`** | The `deploy_upload` response did not include a version. | Call `get_deployment` with `{ "site": "bourxe-api" }` to read the latest version, then poll with `{ "site": "bourxe-api", "version": <N> }`. The deploy script does this fallback. |
| **Build fails looking for `/dist` (Static SPA detected)** | `vite` or `vite.config.js` leaked into the upload archive, or the build used the wrong `package.json`. | Rebuild with `bun scripts/build-cloudzyro-backend-zip.cjs`. Verify that `package.json` inside `cloudzyro-server-only.zip` matches `package.backend.json`. |
| **Dependency install failure on Cloudzyro** | The archive includes a stale or mismatched `bun.lock`. | Confirm that `cloudzyro-server-only.zip` excludes `bun.lock`, so Cloudzyro resolves only the backend dependencies from `package.json`. |
| **HTTP `503 Service Unavailable` or timeout on first request** | The free-tier Cloudzyro container sleeps after inactivity, or the container is still starting after deploy. | Poll `get_deployment` until the status is `Live now`. Retry `/health` after the container wakes, or configure external uptime pings to `/health`. |
| **HTTP `500 Module Import Failed` on `/api/*`** | `api/` or `src/` has a missing file or a broken relative import. | Run `bun run typecheck` and `bun test src/tests/ai-assistant/server.test.ts` locally, then rebuild and redeploy the ZIP. |
| **Vault decryption errors (`authentication tag` failure)** | `SUPABASE_SERVICE_ROLE_KEY` or `BOLU_ENCRYPTION_KEY` does not match the stored `key_version`. | The public health response does not report credential presence or vault details. Review the authorized host configuration and use a separate approved vault or provider check. |
| **CORS errors in the browser or the Android WebView** | `Origin` is blocked, or `VITE_API_URL` is unset or misspelled. | Test the `OPTIONS` preflight with `curl`. Verify `VITE_API_URL=https://bourxe-api.cloudzyro.app` on Vercel with no trailing slash, then redeploy Vercel. |
| **Vercel frontend works, Bolu and payments fail** | The Cloudzyro backend is down or sleeping while the Vercel static SPA stays online. | Probe `https://bourxe-api.cloudzyro.app/health`. The Vercel SPA continues to serve the UI independently of Cloudzyro uptime. |
| **Port binding failure** | The server hardcodes a port other than `process.env.PORT`. | Verify that `server.ts` keeps `const port = Number(process.env.PORT) || 3000`. |
| **Updating backend code** | Code changes in `server.ts`, `api/`, or `src/lib/ai-assistant/`. | Run `bun run typecheck` and rebuild the local archive with `bun scripts/build-cloudzyro-backend-zip.cjs`. Deployment actions need separate authorization. |

`UNKNOWN`: This guide cannot verify the specific Cloudzyro console log-streaming paths and container restart buttons without access to the live Cloudzyro web dashboard. When you use MCP, `get_deployment` reports the deployment status and console URLs at `https://console.cloudzyro.com/bigdrops/sites/stf5d978b3bea505c3/deploys/<deploy_id>`.

---

## 10. Security Considerations

1. **Never expose server secrets through Vercel `VITE_*` variables:** Never prefix `SUPABASE_SERVICE_ROLE_KEY`, `BOLU_ENCRYPTION_KEY`, `BOLU_PROVIDER_API_KEY`, or `TELEGRAM_BOT_TOKEN` with `VITE_`. Vite inlines all `VITE_*` variables into the public browser bundle.
2. **Local environment files:** `OBSERVATION`: The Cloudzyro packaging script excludes every basename that begins with `.env`, vault-runtime environment filenames, and symbolic links. It does not copy `.env` into the archive. The runtime code loads `.env` only for exact `NODE_ENV=development`, and the Cloudzyro backend manifest does not set that value. This guide does not verify the live Cloudzyro `NODE_ENV` and environment.
3. **Vault key versioning:** `src/lib/ai-assistant/bolu-secret-vault.ts` supports `key_version` 1 and `key_version` 2. `key_version` 1 uses HMAC-SHA256 from `SUPABASE_SERVICE_ROLE_KEY` with the salt `bourxe-bolu-vault-v1`. `key_version` 2 uses the dedicated `BOLU_ENCRYPTION_KEY`. If you rotate these keys without re-encrypting `app_ai_provider_connections`, the stored provider keys become unreadable.
4. **Platform admin authorization:** `/api/bolu-provider-config` and `/api/ai-usage` enforce `verifyPlatformAdmin(request)`. This check prevents workspace owners and members from reading global AI infrastructure keys or cross-tenant usage ledgers.

---

## 11. Relevant Repository Files and References

| File | Role |
| :--- | :--- |
| [`server.ts`](../../server.ts) | Persistent Bun HTTP router, CORS handler, environment loader, and generic health responses. |
| [`package.backend.json`](../../package.backend.json) | Sanitized backend manifest that the packager copies as `package.json` for Cloudzyro builds. |
| [`scripts/build-cloudzyro-backend-zip.cjs`](../../scripts/build-cloudzyro-backend-zip.cjs) | Stages and packages `cloudzyro-server-only.zip`. |
| [`api/bolu-chat.ts`](../../api/bolu-chat.ts) | Streaming SSE AI chat endpoint. |
| [`api/bolu-save.ts`](../../api/bolu-save.ts) | Gate 2 authenticated document persistence endpoint. |
| [`api/bolu-provider-config.ts`](../../api/bolu-provider-config.ts) | Platform-admin AI provider and routing configuration endpoint. |
| [`api/ai-usage.ts`](../../api/ai-usage.ts) | Platform-admin AI usage ledger endpoint. |
| [`api/upload-payment-attachment.ts`](../../api/upload-payment-attachment.ts) | Payment proof upload and Telegram forwarding endpoint. |
| [`api/edit-payment-caption.ts`](../../api/edit-payment-caption.ts) | Void payment Telegram caption update endpoint. |
| [`src/lib/ai-assistant/bolu-secret-vault.ts`](../../src/lib/ai-assistant/bolu-secret-vault.ts) | AES-256-GCM encryption and `key_version` 1/2 master key derivation. |
| [`src/pages/settings/bolu-provider/api.ts`](../../src/pages/settings/bolu-provider/api.ts) | Frontend API base URL resolution (`VITE_API_URL` plus the Capacitor fallback). |
| [`src/lib/ai-assistant/bolu-transport.ts`](../../src/lib/ai-assistant/bolu-transport.ts) | Frontend SSE transport that calls `${VITE_API_URL}/api/bolu-chat`. |
| [`vercel.json`](../../vercel.json) | Vercel SPA routing and `deploymentEnabled: false` configuration. |
| [`src/tests/ai-assistant/server.test.ts`](../../src/tests/ai-assistant/server.test.ts) | Unit tests for `server.ts` routing, CORS, Capacitor origins, and `/health`. |
| [`docs/integrations/persistent-bun-vps-deployment.md`](./persistent-bun-vps-deployment.md) | Generic PaaS/VPS sanitized-archive architecture guide. |
| [`supabase/database-workflow.md`](../../supabase/database-workflow.md) | Companion operational guide for the Supabase CLI and migrations. |
