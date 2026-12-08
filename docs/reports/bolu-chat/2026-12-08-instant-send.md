# Bolu Chat: Instant Send for Suggestions and Typed Messages

- **Date:** 2026-12-08
- **Repository:** `C:\Users\DELL\Desktop\bigdrops-app`
- **Base commit:** `3678950dbd1ca3fc7cca450ec700aef5a46cdbc7` (`git rev-parse HEAD`)
- **Task type:** Frontend-only performance fix in the Bolu send path
- **Vercel redeploy:** **Required** (frontend change)

## 1. Send path (measured by reading the code)

Both the suggestion chip and the composer submit reach the same function:

| Step | File | Function |
| --- | --- | --- |
| Starter chip (empty thread) | `src/components/ai-assistant/chat/assistant-chat-thread.tsx` | `onSend(sug)` button handler |
| Contextual chip | `src/components/ai-assistant/chat/BoluChatWorkspace.tsx` | `onClick={() => void handleSend(sug)}` |
| Composer submit | `src/components/ai-assistant/chat/BoluChatWorkspace.tsx` | `handleSubmit` -> `handleSend` |
| Send orchestration | `src/lib/ai-assistant/hooks/useBoluThread.ts` | `submitMessage` -> `submitMessageCore` |
| Conversation auto-provision | `src/lib/ai-assistant/hooks/useBoluConversations.ts` | `createConversation` (via `onEnsureConversation`) |
| Grounding facts | `src/lib/ai-assistant/bolu-generation.ts` | `resolveBoluFacts` |
| Facts queries | `src/lib/ai-assistant/bolu-data.ts` | `resolveOperationFacts`, `readBoluContextFacts`, `searchBoluClients`, `queryClientMatches` |
| Provider request | `src/lib/ai-assistant/bolu-transport.ts` | `sendBoluProviderRequest` -> `fetch('/api/bolu-chat')` |

Chip clicks already shared the typed-send path in the mounted workspace (`handleSend` -> `submitMessage`). The legacy `runtime.suggest()` path in `AssistantSheet.tsx` is not mounted anywhere in `src/`, so no second chip path is reachable in the app.

## 2. Awaits before the first provider request

### Before

Sequential, in this order:

1. `createConversation`: `await supabase.auth.getUser()` - **network** (auth round trip). [only when the thread is new]
2. `createConversation`: `await bolu_conversations.insert(...)` - **data write**. [new thread]
3. `createConversation`: `await fetchConversations()` - **data read** (full rail reload, plus possible title backfill). [new thread]
4. `submitMessageCore`: `await supabase.auth.getUser()` - **network** (auth round trip).
5. `submitMessageCore`: `await resolveFacts(clean)` - **data lookups**:
   - starter chip text `Help me prepare a professional response to this business enquiry.` was classified as a client hint (`this business enquiry.`), so `searchBoluClients` ran up to **4 sequential queries** (full phrase, then each token) before giving up;
   - read intents run `readBoluContextFacts` (1+ queries);
   - genuine client/document/catalog hints run the matching queries.
6. `submitMessageCore`: `await bolu_messages.insert(user row)` - **data write**.
7. `sendBoluProviderRequest`: `await supabase.auth.getSession()` - **local** (no network), then the provider `fetch`.

### What was on screen on submit

The user bubble was appended to thread state only **after** await 6 resolved (`setMessages` after the insert), and `clerkState` was set to `thinking` only just before it. The composer text was cleared only then too (`onAccepted`). So a new-thread send showed no change at all for the whole chain above.

## 3. Changes

| File | Change |
| --- | --- |
| `src/lib/ai-assistant/hooks/useBoluThread.ts` | Append the user turn as a `pendingUserMessage` overlay and set `clerkState = 'thinking'` synchronously, before any await. Start `resolveFacts` immediately and await it only right before `runGeneration`, so lookups overlap conversation creation and the user-row insert. Replace the auth `getUser()` with the local `getSession()` for `sender_id` (the transport already authenticates with `getSession`; RLS enforces authorization). Add an in-flight ref so a second tap/chip during the pre-stream window cannot duplicate the turn. Clear the overlay and restore `idle` on every failure exit. |
| `src/lib/ai-assistant/hooks/useBoluConversations.ts` | `createConversation` uses `getSession()` instead of `getUser()`, and the rail refresh (`fetchConversations`) runs in the background instead of before returning. |
| `src/lib/ai-assistant/bolu-capabilities.ts` | `isPlausibleClientName` rejects determiner-led lowercase fragments (`this business enquiry`), while still accepting capitalized names (`The Place Ltd`). This removes the pointless directory queries for prose. |
| `src/components/ai-assistant/chat/assistant-chat-thread.tsx` | Render a pending assistant row (`Preparing your request…`) between submit and the first streamed turn; hide edit/copy on the not-yet-persisted user turn. |
| `src/tests/ai-assistant/bolu-capabilities.test.js` | One regression test for the hint classification. |

Approval gates, approval tokens, save logic and the provider pool were not touched. Gate rules still run inside `interpretBoluProposal` / Gate 1 / Gate 2 before any proposal is shown or saved.

### After

Sequential before the provider request:

1. `createConversation`: `getSession()` - **local**; `bolu_conversations.insert(...)` - **data write**; rail refresh is backgrounded.
2. `submitMessageCore`: `bolu_messages.insert(user row)` - **data write**.
3. `sendBoluProviderRequest`: `getSession()` - **local**, then the provider `fetch`.

`resolveFacts` runs concurrently with 1 and 2 and is awaited just before the request. The user bubble and pending row render in the same frame as the click.

## 4. Timing before/after (code paths, not browser measurements)

Counted as sequential network round trips before the provider `fetch` - **not milliseconds**, and not a browser measurement:

| Scenario | Before | After |
| --- | --- | --- |
| Starter chip, new thread | up to 10 (2 auth + 1 conv write + 1 conv read + 4 client queries + 1 msg write) | 2 (conv write, msg write); facts run in parallel and issue 0 queries |
| Typed plain message, existing thread | 2 (auth + msg write) | 1 (msg write) |
| Message with a real client hint | 2 + n client queries, sequential | max(1 msg write, n client queries), parallel |
| User bubble visible | after the whole chain before the write | immediately (same frame) |

No browser or wall-clock timing was measured; none is claimed.

## 5. Verification

- `bun run audit:load`: ran; only pre-existing warnings.
- `bun run typecheck` (`tsc --noEmit`): **2 errors, both pre-existing and unrelated to this change**, in files already modified/untracked before this task:
  - `src/components/ui/pagination.tsx(4,38)` - missing `@radix-ui/react-pagination` (untracked user file).
  - `src/pages/settings/SystemLogsSettingsSection.tsx(20,8)` - `SystemLogPager` has no default export (pre-existing modified files).
  - No error in any file changed here.
- Targeted Bolu chat tests (`bun test` on 10 files: capabilities, business-context parity, canonical persistence, offline queue, UI remediation, interaction hardening, chat interaction enhancement, mobile conversation experience, conversational behaviour, conversational suggestions): **151 pass, 0 fail**.
- Full `src/tests/ai-assistant/`: **896 tests, 886 pass, 2 skip, 8 fail**. The 8 failures are pre-existing and unrelated (secret-vault/redacted-key env failures, a `bolu-data` mock assertion, live-provider mock gaps, and `bolu-operational-remediation`'s `status: 'saving'` source assertion, which is also absent at HEAD). None is in a file changed here.

## 6. Limitations

- No live browser session or backend run was performed, so perceived latency and the overlay rendering were not observed at runtime; verification is static (typecheck + tests).
- `git status` also shows unrelated pre-existing modified and untracked work (e.g. `opencode.json`, `AppShell.tsx`, `pagination.tsx`, design-lab harnesses); it was left untouched.
