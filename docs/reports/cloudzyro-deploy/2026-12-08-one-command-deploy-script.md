# One-Command Cloudzyro Deploy Script

- **Date:** 2026-12-08
- **Repository:** `C:\Users\DELL\Desktop\bigdrops-app`
- **Status:** **Blocked** - the dry run stops at typecheck (two pre-existing unrelated errors), the Cloudzyro OAuth token in both local stores is expired (MCP initialize answers 401), and the archive inspection flags key-shaped fixtures in a shipped test file. Nothing was uploaded or deployed.

## 1. Base state

`git rev-parse HEAD`:

```
3678950dbd1ca3fc7cca450ec700aef5a46cdbc7
```

`git status --short`:

```
 M docs/integrations/cloudzyro-deployment.md
 M opencode.json
 M package.json
 M src/components/ai-assistant/chat/BoluChatWorkspace.tsx
 M src/components/ai-assistant/chat/assistant-chat-thread.tsx
 M src/components/ai-assistant/chat/assistant-model-negotiation.tsx
 M src/components/app/AppShell.tsx
 M src/components/design-lab/design-lab-viewport.css
 M src/components/ui/toaster.tsx
 M src/context/DocumentQueryContext.tsx
 M src/lib/ai-assistant/bolu-capabilities.ts
 M src/lib/ai-assistant/hooks/useBoluConversations.ts
 M src/lib/ai-assistant/hooks/useBoluThread.ts
 M src/lib/designLabPreviews.ts
 M src/pages/settings/SystemLogPager.tsx
 M src/tests/ai-assistant/bolu-capabilities.test.js
?? .peek-lab-harness/
?? .perch/mcp.json.bak
?? .sidebar-lab-harness/cache/
?? .sidebar-lab-harness/shots/
?? build_file.py
?? docs/reports/bolu-chat/
?? docs/reports/cloudzyro-deploy/2026-12-08-redeploy-trigger-trace.md
?? scripts/cloudzyro-deploy.cjs
?? src/components/design-lab/document-peek-lab/
?? src/components/ui/pagination.tsx
?? src/lib/ai-assistant/bolu-auto-switch.ts
?? src/pages/DocumentPeekLab.tsx
?? src/tests/ai-assistant/bolu-auto-switch-bound.test.ts
?? write_file.js
```

## 2. Cloudzyro API discovery

### MCP tools visible in this session

None. A tool search for `cloudzyro` returned no tools, so `get_upload_link`, `deploy_upload` and `get_deployment` could not be invoked or introspected live. The guide documents them (`docs/integrations/cloudzyro-deployment.md` §4.4/§4.5) as `REFERENCE`, not live observation:

| MCP tool | Documented input | Documented output |
| --- | --- | --- |
| `get_upload_link` | `{ "site": "bourxe-api" }` | single-use `upload_id` (15 min) and an upload URL `https://api.cloudzyro.com/upload/<token>` |
| `deploy_upload` | `{ "site": "bourxe-api", "upload_id": "<id>", "message": "<summary>" }` | deployment accepted; version/console URL used for polling |
| `get_deployment` | `{ "site": "bourxe-api", "version": <N> }` | status (`Waiting to start` -> `Building` -> `Starting` -> `Live now`) and console URL |

A live `initialize` against the MCP endpoint with the stored token returned **HTTP 401**, so even `tools/list` could not be read.

### Confirmed HTTP endpoints

| Endpoint | Method | Headers | Evidence |
| --- | --- | --- | --- |
| `https://api.cloudzyro.com/mcp` | POST (JSON-RPC, MCP Streamable HTTP) | `Authorization: Bearer <oauth token>`, `Content-Type: application/json`, `Accept: application/json, text/event-stream` | Registered in `.mcp.json`, `opencode.json`, `.agents/mcp_config.json`; guide §4.4; live probe answered 401 (endpoint exists, token rejected) |
| `https://api.cloudzyro.com/upload/<token>` | PUT | `Content-Type: application/zip` | Guide §4.5, `docs/reports/cloudzyro-security/cloudzyro-deployment-security-audit.md` (REFERENCE; not exercised - needs a valid MCP session first) |
| `https://bourxe-api.cloudzyro.app/health` | GET | none | Guide §4.4/§8.1 (not exercised in this run) |
| `https://console.cloudzyro.com/api/auth/oauth2/token` | POST | OAuth refresh grant | Guide §4.5 (not used by the script) |

### Missing / unconfirmed

- No REST path is documented for **getting an upload link** - it exists only as the MCP tool `get_upload_link`.
- No REST path is documented for **triggering a deployment** - only the MCP tool `deploy_upload`.
- No REST path is documented for **deployment status** - only the MCP tool `get_deployment`.

The script therefore speaks MCP JSON-RPC to the confirmed `/mcp` endpoint instead of guessing REST paths, and takes the upload URL from the tool response.

## 3. Token file

| File | Expiry | Status |
| --- | --- | --- |
| `C:\Users\DELL\.local\share\opencode\mcp-auth.json` (`cloudzyro.tokens`) | `2026-12-07T18:17:32.777Z` | **Expired** |
| `C:\Users\DELL\.gemini\mcp-oauth-tokens.json` (`serverName: cloudzyro`) | `2026-12-07T08:19:14.327Z` | **Expired** |

No token value is shown. Neither file is valid, so the script's step 6 refuses to continue. `initialize` with the opencode token was rejected with HTTP 401, confirming the expiry. Reconnecting/refreshing the Cloudzyro MCP OAuth session is required before any real deploy.

## 4. Files changed

- `scripts/cloudzyro-deploy.cjs` (new): the one-command deploy with `--dry-run`. It stops at the first failure, never prints a token, and inspects the archive for forbidden paths/links, frontend packages and key patterns (reporting only file name and masked match).
- `package.json`: one added line, `"cloudzyro:deploy": "node scripts/cloudzyro-deploy.cjs"`.

Nothing else was edited.

## 5. Dry run

`bun run cloudzyro:deploy -- --dry-run` (no secrets appear in this output; nothing was uploaded or deployed):

```
Cloudzyro deploy - DRY RUN (steps 1-6 only, no upload or deploy)

[1/10] Record git state
      HEAD 3678950dbd1ca3fc7cca450ec700aef5a46cdbc7
      git status --short:
         ... (same list as section 1) ...

[2/10] Typecheck
  $ bun run typecheck
$ tsc --noEmit
src/components/ui/pagination.tsx(4,38): error TS2307: Cannot find module '@radix-ui/react-pagination' or its corresponding type declarations.
src/pages/settings/SystemLogsSettingsSection.tsx(20,8): error TS1192: Module '"C:/Users/DELL/Desktop/bigdrops-app/src/pages/settings/SystemLogPager"' has no default export.
  FAIL typecheck failed with exit code 2
error: script "cloudzyro:deploy" exited with code 1
```

The dry run stops at step 2, so steps 3-6 did not run inside it.

## 6. Supplementary verification (outside the dry run)

- `node --check scripts/cloudzyro-deploy.cjs`: passed.
- `bun test src/tests/ai-assistant/server.test.ts`: **21 pass, 2 skip, 0 fail** (23 tests, 1 file).
- Archive inspection of a freshly built `cloudzyro-server-only.zip` (8,137,714 bytes, 1,616 files):
  - no forbidden paths, no symlinks, no frontend packages in `package.json`;
  - **key-shaped fixtures found** in `src/tests/ai-assistant/bolu-save-diagnostic-edit-remediation.test.ts`: `sk- key sk-t...3456` (twice) and `JWT eyJt...lder`. They are fake test fixtures, but the required rule refuses any matching file, so the inspection step fails until those strings are changed or the tests are excluded from the archive.
- Token check: both stores expired (section 3).

## 7. Verdict

**Blocked.** Reasons, in the order the script hits them:

1. `bun run typecheck` fails with two pre-existing errors in `src/components/ui/pagination.tsx` and `src/pages/settings/SystemLogsSettingsSection.tsx` (unrelated to this task, not fixed here).
2. The Cloudzyro OAuth token is expired in both local stores (MCP `initialize` -> 401), so no upload link or deployment can be obtained.
3. The archive inspection flags key-shaped test fixtures in `src/tests/ai-assistant/bolu-save-diagnostic-edit-remediation.test.ts`.

No real deploy was requested in this run, so nothing was deployed.
