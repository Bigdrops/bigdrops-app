# Bolu transport safety follow-up: no network replay and shared auth refresh

This report was written by OpenCode (Hy4 flash) on 2026-12-16 via the OpenCode harness.

Objective: verify backend `turnId` deduplication before allowing an automatic network retry, centralize the session refresh behind one single-flight helper, and skip the 401 retry when refresh fails.

Scope: targeted follow-up patch. No server change, no deploy, no commit, no push, no `bun run build`. Gate 1, Gate 2, approval tokens, save logic, provider pool routing and server CORS code were not changed. Git use was limited to `git rev-parse HEAD` (`508bc60a8759224777744f9a7728f6075c58dc04`) and `git status --short`.

Skills used: modern-web-guidance, react-useeffect
Documentation standard: ASD-STE100 Simplified Technical English

## 1. Backend `turnId` deduplication: not confirmed

Evidence:

- `api/bolu-chat.ts` line 390 defines `export async function POST`. Lines 395 to 402 declare the accepted payload fields: `messages`, `contextFacts`, `connectionId`, `modelId`, `tenantId`, `conversationId`. There is no `turnId` field.
- `api/bolu-chat.ts` lines 420 to 424 pass `userId`, `messages` and `contextFacts` to `validateBoluProviderRequest`. No request id or dedup key is checked.
- `src/lib/ai-assistant/bolu-provider.ts` lines 6 to 10 define `BoluProviderRequest` as `userId`, `messages`, `contextFacts`. No `turnId`.
- A search of every file under `api/` and of `server.ts` for `turnId`, `turn_id`, `idempot`, `dedup`, `request_id` and `requestId` returned no matches.

The server starts a fresh provider stream for each accepted POST. A replay after a network drop could start a second provider turn and could duplicate a document mutation.

Decision: the automatic network retry was removed from `POST /api/bolu-chat`. The user's message and the existing manual Retry controls stay in place (`src/components/ai-assistant/chat/assistant-chat-thread.tsx` lines 295 and 341, the `Retry failed request` and `Retry interrupted request` controls). No UI file was changed.

## 2. Changes made

### 2.1 New shared helper: `src/lib/ai-assistant/bolu-session-refresh.ts`

- `getBoluAccessToken()` reads the token at call time through `supabase.auth.getSession()`.
- `refreshBoluSessionOnce()` uses one module-level in-flight promise. Concurrent 401s from chat and provider-config share one `supabase.auth.refreshSession()` call and cannot race refresh-token rotation. The promise is cleared in `finally`, so a later 401 can start a new refresh.
- The helper returns `null` when the refresh fails or yields no `access_token`. It never rejects and never logs a token.

### 2.2 `src/lib/ai-assistant/bolu-transport.ts`

- The initial token comes from `getBoluAccessToken()`.
- The network-error retry and its 1-second delay were removed. A `TypeError: Failed to fetch` now propagates to the existing error path and the manual Retry button.
- On a 401, the code calls `refreshBoluSessionOnce()`. A non-null token triggers exactly one retry with the original request body. A null token triggers no second request; the code falls through to the existing non-ok error, which shows the server error text.
- One console line is written per 401 retry with reason and success. No token is logged.

### 2.3 `src/pages/settings/bolu-provider/api.ts`

- `authHeaders()` now uses `getBoluAccessToken()`; the unused direct `supabase` import was removed.
- A new `fetchWithAuthRetry()` wraps `fetchWithRetry()`. A 401 calls `refreshBoluSessionOnce()` and retries once with the refreshed token. A null token sends no retry. The existing network and 502/503/504 retries inside `fetchWithRetry()` are unchanged.
- `post()` and `boluProviderApi.getStatus()` use `fetchWithAuthRetry()`. Operator logging follows the same reason-and-result format. No token is logged.

### 2.4 `src/tests/ai-assistant/bolu-fresh-token-retry.test.ts`

The file now has 6 tests. New coverage: two concurrent 401s share one `refreshSession()` call; a failed refresh skips the retry; a network drop is not auto-retried; a provider-config 401 retries once with the shared refreshed token. The call-time token and same-turn-body assertions are retained.

Changed assertion, with old and new text:

- Test name and meaning changed from `a network error retries once and does not duplicate the user message` to `does not auto-retry a network drop, so a document mutation cannot be replayed`.
- Old: `expect(result.text).toBe('Recovered reply')`; `expect(fetchCalls).toHaveLength(2)`; `expect(warnLines.some((line) => line.includes('reason=network'))).toBe(true)`.
- New: `await expect(call).rejects.toThrow('Failed to fetch')`; `expect(fetchCalls).toHaveLength(1)`; `expect(refreshCalls).toBe(0)`; `expect(warnLines).toHaveLength(0)`; plus assertions that the single body has one user message.
- Reason: without backend `turnId` deduplication, an automatic replay of a POST is unsafe. No other existing assertion was changed.

## 3. Verification

- `bun run audit:load`: completed. 1212 files scanned, 68 oversized files, 8 broad selects, 1 component fetch, 4 heavy limits. All findings are pre-existing and outside this task.
- `bun run typecheck`: `$ tsc --noEmit`, exit code 0, no error lines.
- `bun test src/tests/ai-assistant/`: 920 tests across 67 files, 908 pass, 2 skip, 10 fail, exit code 1.
- The 10 failures are in four files that this task did not change. Run individually, without the new test file in the same process, they fail the same way: `bolu-commercial-and-gate-lifecycle.test.js` 18 pass / 1 fail; `bolu-operational-activation-corrections.test.js` 16 pass / 5 fail; `bolu-operational-remediation.test.ts` 7 pass / 2 fail; `bolu-secret-vault.test.js` 11 pass / 2 fail. Causes are redacted fixture keys, an em-dash prompt source assertion, and a `status: 'saving'` source assertion from earlier work. None touches auth refresh, transport retry or provider-config retry.
- Changed-area tests, each in its own process: `bolu-fresh-token-retry.test.ts` 6 pass; `bolu-sse-metrics-transport.test.ts` 8 pass; `bolu-clerk-behaviour-fix.test.ts` 15 pass; `bolu-workspace-hook-order.test.ts` 3 pass; `bolu-stage-3a2-modify-parity.test.js` 46 pass; `bolu-stage-3c-presentation-controls.test.js` 26 pass; `bolu-wave1-reliability.test.ts` 12 pass; `server.test.ts` 21 pass, 2 skip. Total: 137 pass, 2 skip, 0 fail.
- `bun run build`: skipped, as required.

Supabase push status: not applicable. No migration or SQL file was changed.

## 4. Report placement and Git state

- The earlier report is at `docs/reports/bolu-chat/2026-12-16-fresh-session-token-single-retry.md`. A glob of `docs/reports/*.md` returned no files, so no report sits directly under `docs/reports/`. No move was needed. This follow-up report is also under `docs/reports/bolu-chat/`.
- `git status --short` was compared with the value captured before this task. Task-attributable paths: `src/lib/ai-assistant/bolu-transport.ts`, `src/lib/ai-assistant/bolu-session-refresh.ts` (new), `src/pages/settings/bolu-provider/api.ts`, `src/tests/ai-assistant/bolu-fresh-token-retry.test.ts`, and this report. `src/tests/ai-assistant/bun-test.d.ts`, the earlier report and `BoluChatWorkspace.tsx` came from the previous task and remain.
- Chat UI paths (`assistant-chat-panel.tsx`, `assistant-chat-parts.tsx`, `assistant-chat-thread.tsx`, `chat/index.ts`, new `DecisionCard.tsx`) appeared in `git status --short` during this task. They were not created or edited by this task and were left untouched. All other modified and untracked paths predate this task and were left untouched.

## 5. Redeploy

- Vercel: redeploy required. All changed files are in `src/` and reach the browser through the client bundle.
- Cloudzyro: no redeploy required. No file under `api/`, `server.ts`, or the backend configuration was changed.

No deploy was run.

## 6. Risks or limitations

- A dropped network request now shows the error immediately. The user must press the existing Retry control. This is deliberate until the backend accepts a dedup key.
- If `refreshSession()` fails, no retry is sent and the server auth error is shown. The user must sign in again.
- Concurrent 401s share one refresh. A 401 that arrives after that refresh has settled starts a new refresh, which is the intended rotation-safe behavior.
- No live Vercel or Cloudzyro behavior was observed. The deployment direction follows from the file locations only.
- No visual or responsive change was made, so no four-class viewport inspection was needed.

Deferred work: add a backend `turnId` dedup key before re-enabling any automatic network replay on POST.
