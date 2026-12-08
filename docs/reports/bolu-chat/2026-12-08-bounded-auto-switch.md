# Bolu: Bounded Auto-Switch and a Stop Path

- **Date:** 2026-12-08
- **Repository:** `C:\Users\DELL\Desktop\bigdrops-app`
- **Base commit:** `3678950dbd1ca3fc7cca450ec700aef5a46cdbc7`
- **Task type:** Frontend fix in the Bolu auto-switch path
- **Vercel redeploy:** **Required** (frontend change)

## 1. The loop (read-only finding)

| Step | File | Function |
| --- | --- | --- |
| 409 is produced | `api/bolu-chat.ts` (lines 461-472, 567-584) | returns `{ code: 'MODEL_UNAVAILABLE', alternatives, failedConnectionId, failedModelId }` with HTTP 409 |
| 409 is surfaced | `src/lib/ai-assistant/bolu-transport.ts` | `sendBoluProviderRequest` throws `ModelUnavailableError` (line 66) |
| 409 is handled | `src/lib/ai-assistant/bolu-generation.ts` | `runBoluGeneration` catch (line 414) calls `options.onModelUnavailable(...)` |
| Prompt and countdown | `src/components/ai-assistant/chat/BoluChatWorkspace.tsx` | `handleModelUnavailable`, the countdown effect, `handleSelectAlternative` |
| Retry | `src/lib/ai-assistant/hooks/useBoluThread.ts` | `resubmitPendingTurn` -> `runGeneration` -> new provider request |

**Retry/switch sites before this change:**

- Countdown expiry in `BoluChatWorkspace`: automatically picked `alternatives[0]`, with **no attempt limit**, **no record of already-tried pairs**, and **no stop condition** (dismissing hid the prompt but the timer kept running). It could pick a **paid** model silently.
- Alternative button (`handleSelectAlternative`): manual, but it could offer a pair already tried in an earlier 409 of the same send.
- `discoverEligibleAlternatives` (`bolu-alternative-discovery.ts`): excludes the exact failed pair and unhealthy connections within one 409, but it knows nothing about pairs the client already tried.

**Client-side or server-side?** The loop is **client-side**. The server returns one terminal 409 per request with alternatives; it does not keep retrying inside the request. The client re-issues the request from `resubmitPendingTurn` after the countdown, and each new 409 re-arms the prompt. Evidence: `ModelUnavailableError` is thrown in the transport, caught in `runBoluGeneration`, and the only caller of `resubmitPendingTurn` after a 409 is the workspace countdown/button.

## 2. Fix

- New pure module `src/lib/ai-assistant/bolu-auto-switch.ts`:
  - `AutoSwitchTracker` remembers every offered and every attempted `connection:model` pair for the send.
  - `recordModelUnavailable` filters the 409 alternatives to untried pairs and decides whether an automatic switch is still allowed.
  - `maxAutoSwitches = min(distinct alternatives offered, 3)` - the attempt cap.
  - `startCountdown` / `tickCountdown` / `stopCountdown` - the countdown only ever yields **free** alternatives, never switches after Stop, and stops when none remains.
- `BoluChatWorkspace.tsx` uses that tracker: the tracker resets on each new send (`handleSend`), manual alternative selection records the pair, and the countdown switches only when `tickCountdown` returns a free, untried alternative. When it returns none, the prompt enters the stopped state: **"No AI model is available right now."** with **Retry** and **Choose model** (the latter expands the untried alternatives for an explicit manual choice).
- Stop controls: the "Auto-switching" banner has a visible **Stop** button, and the pending assistant row has a **Stop** button. Both call `handleStopNegotiation`, which clears the countdown and calls `stopStreaming()` (the existing `AbortController`).
- `useBoluThread.ts` adds a `stopRequestedRef` so a send or resubmit stopped while facts are still resolving does not start generation afterwards; `stopStreaming` sets it and the next send/resubmit clears it.
- `assistant-model-negotiation.tsx` renders the countdown with Stop, or the stopped state with Retry / Choose model, keeping the existing alternative buttons and the 409 payload shape.

Attempt cap: 3 in the worst case (4+ distinct alternatives offered); fewer when fewer distinct alternatives were offered. A pair is never offered twice, and automatic switches are only ever to `isFree` models.

## 3. Tests

`src/tests/ai-assistant/bolu-auto-switch-bound.test.ts` (3 tests, all pass):

1. Feeds 409 payloads whose alternatives all fail again; asserts the send ends exhausted after exactly 3 automatic switches, with no repeated pair and no remaining untried alternative.
2. Pressing Stop before the countdown reaches zero never yields an alternative (no further request); also asserts the workspace stop handler clears the negotiation and calls `stopStreaming()`, and that the prompt receives `onStop`.
3. Paid-only alternatives never auto-switch; with a paid and a free alternative the switch goes to the free one.

## 4. Verification

- `bun run typecheck`: only the two known pre-existing errors remain - `src/components/ui/pagination.tsx` (missing `@radix-ui/react-pagination`) and `src/pages/settings/SystemLogsSettingsSection.tsx` (`SystemLogPager` default export). No error in any file changed here.
- Targeted Bolu chat tests (10 files: auto-switch bound, workspace hook order, failover pool, model manager/picker, model discovery/picker, interaction hardening, chat interaction enhancement, UI remediation, mobile conversation experience, offline send queue): **91 pass, 0 fail**.
- Full `src/tests/ai-assistant/`: **899 tests across 65 files, 889 pass, 2 skip, 8 fail**. The 8 failures are pre-existing and unrelated (secret-vault/redacted-key environment failures, a `bolu-data` mock assertion, live-provider mock gaps, and `bolu-operational-remediation`'s `status: 'saving'` source assertion, which is also absent at HEAD).

## 5. Limitations

- No browser session was run, so the countdown/Stop interaction was verified by the pure state machine and source assertions, not by clicking in the UI.
- Gate 1, Gate 2, approval tokens, save logic, provider pool/quarantine, connections, keys and environment variables were not changed.
- Unrelated pre-existing modified and untracked work in the worktree (e.g. `opencode.json`, `AppShell.tsx`, `pagination.tsx`) was left untouched.
