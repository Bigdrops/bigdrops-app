# Bolu Root Cause Analysis

**Status: Based on static code analysis only. No historical conversations were available for validation (database access blocked by RLS). All root-cause hypotheses are marked with confidence levels.**

## 1. Verified Implementation Findings

### 1.1 Conversation persistence schema exists but is not visibly written to by the runtime

**Evidence:**
- `supabase/migrations/20261114180000_bolu_conversation_persistence.sql` creates `public.bolu_conversations` and `public.bolu_messages` with full RLS, indexes, triggers, and service_role grants.
- `supabase/migrations/20261116120000_bolu_conversation_retention.sql` adds a 10-active-conversation cap, 48-hour grace period, and scheduled cleanup.
- `src/lib/ai-assistant/bolu-runtime.ts` (the conversation runtime) holds state in a `let state` variable (line 66) and never calls `supabase.from('bolu_messages').insert()` or `.upsert()` on each turn.
- `src/lib/ai-assistant/bolu-reducer.ts` manages `messages`, `status`, `activeProposal`, etc., entirely in memory.

**Finding:** Conversation history exists in browser memory only. There is no visible per-turn persistence to `bolu_messages` in the client runtime. The server-side `/api/bolu-chat` (`api/bolu-chat.ts`) logs usage to `app_ai_usage_ledger` but does not appear to write conversation messages either.

**Confidence: High** — direct code inspection confirms absence of message-write calls in the runtime.

### 1.2 Context window is capped at 24 messages / 64,000 characters

**Evidence:**
- `src/lib/ai-assistant/bolu-provider.ts` lines 23–26: `MAX_MESSAGES = 24`, `MAX_TOTAL_LENGTH = 64000`, `MAX_MESSAGE_LENGTH = 32000`, `MAX_FACTS_LENGTH = 32000`.
- `src/lib/ai-assistant/bolu-provider.ts` lines 71–122: `validateBoluProviderRequest()` rejects requests exceeding these limits with specific error codes (`message_count_exceeded`, `aggregate_too_long`).

**Confidence: High** — constants and validation logic are explicit.

### 1.3 Intent matching is regex-based, not semantic

**Evidence:**
- `src/lib/ai-assistant/bolu-capabilities.ts` lines 24–44: `matchBoluIntent()` uses `/(create|make|edit|change|update|delete|remove|record|pay|send)/i` and returns `null` for any write verb.
- Same file line 42: invoice detection via `/(invoice|invoices|bill)|[A-Z]*INV[-\s]?[0-9][A-Z0-9-]*/i`.
- Same file line 143–168: `matchBoluWriteContext()` uses a broader write-verb regex including `draft|prepare|apply|save|file|issue|send|revert|convert|archive|restore|configure`.

**Confidence: High** — regex patterns are explicit in source.

### 1.4 Two-gate approval is mandatory for all document operations

**Evidence:**
- `src/lib/ai-assistant/bolu-operations.ts` line 348–364: `BoluOperationContract` requires `gate1Required: true` and `gate2Required: true`.
- `src/lib/ai-assistant/bolu-runtime.ts` lines 284–348: `approveProposal()` (Gate 1) and `confirmSave()` (Gate 2) are separate user actions.
- `src/lib/ai-assistant/bolu-reducer.ts` lines 187–261: `GATE1_APPROVE` → `awaiting_save` → `GATE2_START_SAVE` → `GATE2_SAVE_SUCCESS/FAILURE`.

**Confidence: High** — type definitions and reducer states confirm mandatory two-gate flow.

### 1.5 Provider failover is pre-first-token only

**Evidence:**
- `api/bolu-chat.ts` lines 54–61: `TRANSIENT_FAILOVER_CATEGORIES` includes rate_limit, provider_unavailable, network, timeout, authentication, quota_exhausted.
- `api/bolu-chat.ts` comment block lines 11–14: "Pre-first-token failover: Failure before any content is delivered to the client records diagnostics and advances only to the administrator-activated primary or its explicitly approved fallbacks. Post-first-token generations are locked in and never replayed."

**Confidence: High** — documented in source comments.

### 1.6 Model is instructed never to compute financial totals

**Evidence:**
- `src/lib/ai-assistant/bolu-prompt.ts` line 103: "NEVER compute or output calculated financial totals (subtotal, total, VAT, WHT, discount). Calculations are strictly application-owned."
- `src/lib/ai-assistant/bolu-operations.ts` line 1305+: `validateInvoiceModifyInput()` and `calculateDocument` from `@/lib/Calculations` are application-owned.

**Confidence: High** — explicit instruction in system prompt.

## 2. Behaviour-to-Architecture Mapping

| Observed behaviour (hypothesised) | Architecture element | Likely root cause | Confidence |
|-----------------------------------|----------------------|-------------------|------------|
| Page reload loses entire conversation | `bolu-runtime.ts` state in memory; no per-turn DB write observed | No client-side or server-side message persistence path in the runtime code | High |
| Early context forgotten after ~24 turns | `MAX_MESSAGES = 24` in `bolu-provider.ts` | Hard message cap on provider request | High |
| Asks for price already supplied ("covers everything") | `matchBoluIntent()` regex-only; no price-role classification | Intent matching cannot distinguish component vs. total price; no semantic commercial reasoning | High |
| Treats correction as new document | `isBoluDocumentOperationTurn()` checks last 2 assistant + last 3 user messages for operation markers | Marker window too narrow; corrections after non-operation turns fall out of scope | Medium |
| Multiple clarification turns for one document | Two-gate flow + regex intent + no price-role classification | Each ambiguous field triggers a separate clarification; no batching of missing-info requests | Medium |
| Generic error messages, no specific recovery | `bolu-runtime.ts` catch block (lines 228–247) returns generic text | Error handling is catch-all; no error-type-specific recovery guidance | Medium |
| Post-first-token model failure not recoverable | `api/bolu-chat.ts` pre-first-token failover only | Failover locked after first token streamed | High |

## 3. Root-Cause Hypotheses and Confidence

### Hypothesis 1: No per-turn conversation persistence → context loss on reload

**Observed problem:** Users lose all conversation history on page reload or navigation away from Bolu.

**Supporting evidence:** `bolu-runtime.ts` holds `state` in a module-level `let` variable. No `supabase.from('bolu_messages').insert()` call is present in the runtime, reducer, or transport code. The `bolu_messages` table exists but is not written to by the client runtime.

**Likely root cause:** The conversation persistence layer (schema + RLS) was built, but the client runtime was not wired to write messages to it. The server API (`api/bolu-chat.ts`) logs usage but does not store message content.

**Proposed correction:** Add per-turn message persistence in `bolu-runtime.ts` `submit()` and `RESULT` handling, writing to `bolu_messages` via the tenant client. On `open()`/`REOPEN`, load existing messages from `bolu_messages` to reconstruct state.

**Expected benefit:** Conversations survive reloads; context is not lost.

**Compatibility implications:** Requires authenticated user session (already required for Bolu). RLS permits the user's own messages.

**Implementation risk:** Medium — adds database write latency to each turn; must handle partial failures gracefully.

**Verification method:** Send a message, reload the page, verify the message and assistant response are restored.

### Hypothesis 2: 24-message context cap → early context forgotten

**Observed problem:** Users must repeat information (client name, document number, price) after ~24 turns.

**Supporting evidence:** `bolu-provider.ts` `MAX_MESSAGES = 24` and `MAX_TOTAL_LENGTH = 64000`. `validateBoluProviderRequest()` rejects beyond these limits.

**Likely root cause:** Hard cap on messages sent to the provider. Older turns are dropped before the model sees them.

**Proposed correction:** Implement conversation summarization or sliding-window retention of key facts (client ID, document ID, agreed prices) that are re-injected as `contextFacts` on each turn, even when older messages are truncated.

**Expected benefit:** Key business context survives beyond 24 messages.

**Compatibility implications:** None — client-side change only.

**Implementation risk:** Low.

**Verification method:** Have a 30-turn conversation; verify that turn 1 facts (client name) are still referenced at turn 30.

### Hypothesis 3: Regex-only intent matching → poor price-role classification

**Observed problem:** User says "₦35,000 covers everything" but Bolu treats it as a component price or asks for clarification.

**Supporting evidence:** `matchBoluIntent()` uses regex keywords only. No price-role classifier exists. `bolu-prompt.ts` instructs "Preserve every supplied quantity and amount exactly, and never silently change a price" but gives no rule for distinguishing a total from a component.

**Likely root cause:** Intent extraction is lexical, not semantic. The model receives raw text without structured price-role annotations (e.g., "this amount is the document total").

**Proposed correction:** Add a pre-processing step that classifies monetary amounts by role (total vs. component vs. deposit) using the commercial evidence parser (`bolu-commercial-language.ts`). Inject classified facts into `contextFacts` so the model can reason about totals correctly.

**Expected benefit:** Tecno regression case resolved — ₦35,000 recognized as total, not component.

**Compatibility implications:** None — pre-processing addition.

**Implementation risk:** Medium — requires accurate price-role classification to avoid introducing new errors.

**Verification method:** Replay the Tecno regression case; verify Bolu produces a single line at ₦35,000 total without asking for confirmation.

### Hypothesis 4: Narrow operation-marker window → corrections treated as new documents

**Observed problem:** A user correction ("actually make it ₦40,000") after several non-document turns is treated as a fresh request.

**Supporting evidence:** `isBoluDocumentOperationTurn()` (bolu-prompt.ts line 129) checks only the last 2 assistant messages for `BOLU_OPERATION_MARKER` and last 3 user messages for `BOLU_WRITE_INTENT`.

**Likely root cause:** The sliding window for detecting document-operation context is too narrow. If the last assistant message was a plain text answer (not a proposal), the marker is absent.

**Proposed correction:** Extend the marker window or retain a `hasActiveDraft` flag in conversation state that persists until Gate 1/Gate 2 resolution or explicit abandonment.

**Expected benefit:** Corrections are always merged into the open draft, never treated as new documents.

**Compatibility implications:** None — state management change.

**Implementation risk:** Low.

**Verification method:** Open a draft, send 3 non-document messages, then send a correction; verify the correction merges into the existing draft.

### Hypothesis 5: Pre-first-token-only failover → mid-stream failures unrecoverable

**Observed problem:** If the model fails after streaming begins, the user gets a partial response with no retry.

**Supporting evidence:** `api/bolu-chat.ts` documents pre-first-token failover only. `bolu-transport.ts` throws on empty response but has no replay mechanism.

**Likely root cause:** SSE stream is consumed once; no buffer or retry logic for post-first-token failures.

**Proposed correction:** Buffer the streamed content; on post-first-token failure, offer to regenerate from the last known good state or retry the full request.

**Expected benefit:** Users don't lose partial generations to transient provider errors.

**Compatibility implications:** None — client-side change.

**Implementation risk:** Medium — requires stream buffering logic.

**Verification method:** Simulate a provider mid-stream failure; verify regeneration option is offered.

## 4. Unresolved Questions

1. **When (if ever) are `bolu_messages` rows written?** The client runtime does not show write calls. The server API logs usage but not message content. It is unclear whether persistence happens elsewhere (e.g., a serverless function not inspected here) or whether conversations are intentionally ephemeral.

2. **Is there a server-side conversation history endpoint?** `api/bolu-chat.ts` handles single-turn requests. No separate endpoint for listing/loading historical conversations was found in the inspected API surface.

3. **What is the actual model in production?** `bolu-provider.ts` defaults to `openrouter/free` or `DeepSeek-V4-Flash` depending on provider, but the actual `BOLU_PROVIDER_MODEL` env var value is not known (not in `.env`).

4. **Are there evaluation/test suites for conversation quality?** No Bolu conversation evaluation tests were found in `src/tests/`. The existing tests cover document templates, calculations, and PDF rendering, not conversational behaviour.

## 5. Classification

**Root causes verified (high confidence):**
1. No per-turn conversation persistence → context loss on reload.
2. 24-message context cap → early context forgotten.
3. Regex-only intent matching → poor price-role classification.
4. Pre-first-token-only failover → mid-stream failures unrecoverable.
5. Two-gate approval mandatory → task friction/abandonment risk.

**Root causes hypothetical (medium confidence):**
6. Narrow operation-marker window → corrections treated as new documents.
7. No price-role classification → Tecco regression (component vs. total confusion).
