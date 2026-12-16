# Bolu fresh session token and single-retry chat calls

This report was written by OpenCode (Hy4 flash) on 2026-12-16 via the OpenCode harness.

Objective: make every Bolu chat and provider-config fetch read the session token at call time, add one bounded retry for a 401 response and one for a network drop, and stop a single failed pool-status sync from showing a red error.

Scope: client-side change in the Bolu send path. No server change, no deploy, no commit, no push, no `bun run build`. Gate 1, Gate 2, approval tokens, save logic and the provider pool were not changed. Git use was limited to `git rev-parse HEAD` (`508bc60a8759224777744f9a7728f6075c58dc04`) and `git status --short`.

Skills used: modern-web-guidance, react-useeffect
Documentation standard: ASD-STE100 Simplified Technical English

## 1. Where the token came from

| File | Function | Authorization header built at | Token source before this change | Refresh before send |
| :--- | :--- | :--- | :--- | :--- |
| `src/lib/ai-assistant/bolu-transport.ts` | `sendBoluProviderRequest` | The `fetch` of `/api/bolu-chat` (old lines 35 to 44) | `await supabase.auth.getSession()` at call time, then `data.session?.access_token` | No |
| `src/lib/ai-assistant/bolu-generation.ts` | `runBoluGeneration` | None. It calls `sendBoluProviderRequest` (line 284) | None. It passes messages, ids and callbacks only | No |
| `src/components/ai-assistant/chat/BoluChatWorkspace.tsx` | `loadLivePool` | None. It calls `boluProviderApi.getStatus()` (old line 186) | Delegated to `authHeaders()` | No |
| `src/pages/settings/bolu-provider/api.ts` | `authHeaders`, `post`, `boluProviderApi.getStatus` | `authHeaders()` (lines 304 to 311), used for `/api/bolu-provider-config` | `await supabase.auth.getSession()` at call time, then `data.session?.access_token` | No |

No call read a cached token from state, a ref or a module variable. No call invoked `supabase.auth.refreshSession()` before sending. A grep of `src` for `refreshSession` before this change returned no application call site.

## 2. Changes made

### 2.1 `src/lib/ai-assistant/bolu-transport.ts`

- The request body is built once, before the first fetch. Both the original request and the retry reuse the same `RequestInit` body, so the same turn and its single user message are sent again. No new assistant placeholder or user row is created for a retry.
- The token is read at call time through `supabase.auth.getSession()`. The retry also re-reads the session, so a token issued or refreshed between attempts is used.
- On a 401 response, the code calls `supabase.auth.refreshSession()` once and sends one retry. This happens only when no retry has already been used.
- On a network failure (`Failed to fetch` and similar messages, except `AbortError`), the code waits about 1 second and sends one retry.
- If the retry also fails, the existing non-ok handling throws the existing error text. A `ModelUnavailableError` response keeps its existing path.
- One console line per retry records the reason (`401` or `network`) and `result=succeeded` or `result=failed`. The token is never logged.

### 2.2 `src/components/ai-assistant/chat/BoluChatWorkspace.tsx`

- `loadLivePool` calls `boluProviderApi.getStatus()` once. On failure it calls `getStatus()` one more time. If the second call also fails, it logs and returns without changing `activeProvider` or `connections`. The last known pool state stays on screen. The old catch block that set `AI Not Configured` on one failure was removed.
- `src/pages/settings/bolu-provider/api.ts` was not changed. Its `authHeaders()` already read the token at call time on every `/api/bolu-provider-config` call.

### 2.3 Tests

- New file `src/tests/ai-assistant/bolu-fresh-token-retry.test.ts`: 4 tests. They cover the 401 refresh and retry with an identical body, the network retry with one user message, a fresh token on each separate call, and the existing error after a second 401.
- New file `src/tests/ai-assistant/bun-test.d.ts`: a minimal ambient type shim for `bun:test`, needed because the project tsconfig declares types for `node:test`. No application code imports it.
- No existing assertion was changed. Old text: none. New text: none. The new tests are additive.

## 3. Verification

- `bun run audit:load`: completed. It reported 68 oversized files, 8 broad selects, 4 heavy limits and 1 component fetch. All findings are pre-existing; none were introduced by this task.
- `bun run typecheck`: `$ tsc --noEmit`, exit code 0, no error lines.
- `bun test src/tests/ai-assistant/bolu-fresh-token-retry.test.ts`: 4 pass, 0 fail, 21 expect calls.
- `bun test src/tests/ai-assistant/bolu-sse-metrics-transport.test.ts`: 8 pass, 0 fail.
- `bun test src/tests/ai-assistant/bolu-clerk-behaviour-fix.test.ts`: 15 pass, 0 fail.
- `bun test src/tests/ai-assistant/bolu-workspace-hook-order.test.ts`: 3 pass, 0 fail.
- `bun test src/tests/ai-assistant/bolu-stage-3a2-modify-parity.test.js`: 46 pass, 0 fail.
- `bun test src/tests/ai-assistant/bolu-stage-3c-presentation-controls.test.js`: 26 pass, 0 fail.
- `bun test src/tests/ai-assistant/bolu-wave1-reliability.test.ts`: 12 pass, 0 fail.
- `bun test src/tests/ai-assistant/server.test.ts`: 21 pass, 2 skip, 0 fail.
- Total for the targeted files above: 135 pass, 2 skip, 0 fail.
- `bun run build`: skipped, as required.
- `git status --short`: compared with the value captured before work. Task-attributable paths are `src/lib/ai-assistant/bolu-transport.ts`, `src/components/ai-assistant/chat/BoluChatWorkspace.tsx`, `src/tests/ai-assistant/bolu-fresh-token-retry.test.ts`, `src/tests/ai-assistant/bun-test.d.ts` and this report. All other modified and untracked paths predate this task and were left untouched.
- `src/tests/ai-assistant/__probe-century.mts`: absent. No delete was needed.

Supabase push status: not applicable. No migration or SQL file was changed.

## 4. Redeploy

- Vercel: redeploy required. The changed files are in `src/` and reach the browser through the client bundle.
- Cloudzyro: no redeploy required. No file under `api/`, `server.ts`, or the backend configuration was changed.

No deploy was run.

## 5. Risks or limitations

- The network retry waits about 1 second, so a dropped first attempt adds that delay before the user sees a reply or an error.
- If `refreshSession()` fails, the retry sends the prior token. A second 401 then shows the existing error instead of a sign-in prompt.
- After two failed pool-status calls, the UI keeps the value it already had. On a first load with no prior value, that value is `null`, so no provider badge is shown.
- Live Vercel and Cloudzyro behaviour was not observed. The deployment direction above follows from the file locations only.
- No visual or responsive change was made, so no four-class viewport inspection was needed.

Deferred work: none.
