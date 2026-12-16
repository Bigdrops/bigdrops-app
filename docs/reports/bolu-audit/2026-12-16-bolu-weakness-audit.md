# Bolu Weakness Audit

Date: 2026-12-16
HEAD: `36a0788335e031d86ba9dcaf9a3e01d00da06c1`

`git status --short` at audit start:

```text
 M docs/integrations/cloudzyro-deployment.md
 M scripts/cloudzyro-deploy.cjs
 M src/components/document-peek/use-document-peek.ts
?? .peek-lab-harness/
?? .perch/mcp.json.bak
?? .sidebar-lab-harness/cache/
?? .sidebar-lab-harness/shots/
?? .vercelignore
?? build_file.py
?? components.json.bak-20261208
?? src/components/document-peek/peek-haptics.ts
?? src/components/document-peek/press-hold.ts
?? src/tests/critical/cloudzyroDeploy.test.js
?? src/tests/critical/documentPeekHold.test.js
?? write_file.js
```

Scope: Part B code-evidence audit and Part C prioritised plan. Read-only: no product code, tests, migrations, deployment settings, commits, pushes, deploys, or database writes. The only Git commands used were `git rev-parse HEAD` and `git status --short`.

## Part B. Weakness Audit

### B1. Transient Failures and Retries - CONFIRMED (gap)

Retry counts are not uniform and some failure modes get no automatic retry:

| Path | Current retry count | Evidence |
| :--- | :--- | :--- |
| Manual/pinned chat request | 2 upstream attempts for a transient 5xx/connection failure: initial call plus 1 retry. | `api/bolu-chat.ts:488-522` |
| Automatic routing request | Policy `maxAttempts` capped at 4 (`Math.min(policyDecision.maxAttempts || 4, 4)`, `HARD_MAX_ATTEMPTS = 4`), plus 1 retry per transient connection, so up to 8 upstream provider calls. | `src/lib/ai-assistant/routing/bolu-policy-router.ts:42,110`; `api/bolu-chat.ts:644-800` |
| Client 401 handling | 1 retry only after `refreshBoluSessionOnce()` succeeds; no retry for 5xx responses. | `src/lib/ai-assistant/bolu-transport.ts:60-90` |
| Client network fetch failure | 0 automatic retries; fetch rejection propagates to generation failure. | `src/lib/ai-assistant/bolu-transport.ts:85-96` |
| Empty model reply | 0 automatic retries; throws `Bolu returned an empty response.` | `src/lib/ai-assistant/bolu-transport.ts:133` |
| Pool/status load | 1 retry of the GET request. | `src/components/ai-assistant/chat/BoluChatWorkspace.tsx:186-207` |
| Manual user retry | Failed and interrupted messages expose Retry/Regenerate controls; offline send queue also retries. | `src/components/ai-assistant/chat/assistant-chat-thread.tsx:276-331`; `src/components/ai-assistant/chat/BoluOfflineBanner.tsx` |

Result: the known empty-response gap is real (0 retries), and network-drop has no automatic client retry, while server-side paths may retry up to 4 routing attempts and 8 upstream calls. The user cannot see any of those counts.

### B2. Error States - PARTIAL

User-visible strings in the chat path (exact strings from code):

**Transport and API errors**
- `Sign in to use Bolu.` (`src/lib/ai-assistant/bolu-transport.ts:64`; `api/bolu-chat.ts:393`)
- `Bolu is not available right now.` (`src/lib/ai-assistant/bolu-transport.ts:96`, fallback)
- Server JSON `error` values returned by `diagnosticsToError`: `Bolu provider authentication failed. A platform administrator must verify the connection credential in Settings.`; `Bolu is rate-limited by the AI provider.` (plus optional ` Retry in about Ns.`); `The configured Bolu model or endpoint was not found. A platform administrator must review the connection.`; `The AI provider rejected the request: <message>`; `The AI provider request timed out. Please try again.`; `Bolu could not reach the AI provider. Please try again.`; `Bolu is temporarily unavailable from the provider. Please try again.` (`api/bolu-chat.ts:92-118`)
- `The selected AI model is currently unavailable.` (`api/bolu-chat.ts:465`, `:577`)
- `Bolu returned no response stream.` (`src/lib/ai-assistant/bolu-transport.ts:112`)
- `Bolu returned an empty response.` (`src/lib/ai-assistant/bolu-transport.ts:133`)
- `Inference request failed.` fallback and `Bolu could not complete this request: <errorMsg>` (`src/lib/ai-assistant/bolu-generation.ts:459-465`). A raw browser connection failure such as `Failed to fetch` reaches this template with no friendly mapping.

**Assistant message and thread UI**
- `Request Failed` (`src/components/ai-assistant/chat/assistant-chat-thread.tsx:272`)
- `Inference request could not be completed.` fallback (`assistant-chat-thread.tsx:273`)
- `Retry failed request` (`assistant-chat-thread.tsx:282`)
- `Generation stopped by user` (`assistant-chat-thread.tsx:304-306`)
- `Generation Interrupted` (`assistant-chat-thread.tsx:316`)
- `Inference request disconnected before completion.` (`assistant-chat-thread.tsx:227`)
- `Retry interrupted request` (`assistant-chat-thread.tsx:328`)

**Proposal, auth, and conversation errors**
- `Invalid or expired session. Sign in again.` (`src/lib/ai-assistant/bolu-auth.ts:159`)
- `Failed to load conversation messages.` (`src/lib/ai-assistant/hooks/useBoluThread.ts:189`)
- `This proposal changed in another session. The latest version has been reloaded.` (`useBoluThread.ts:217`)
- `Please select or create a conversation to chat.`; `No active business entity selected.`; `Failed to save message.` (`useBoluThread.ts:430,438,500`)
- `Could not locate the selected proposal. Please refresh the chat.`; `This proposal has expired. Please create a new proposal.`; `This proposal has no durable message record. Ask Bolu to prepare it again.`; `This proposal changed in another session. Review the latest version before approving.`; `Sign in again to approve this proposal.` (`useBoluThread.ts:673-712`)
- `No approved proposal awaiting save.`; `Operation ID mismatch.`; `Gate 1 approval is missing or does not match this proposal version. Review it again.`; `Gate 2 confirmation could not be bound to this proposal version.`; `No durable proposal record was found for this save.`; `This proposal changed in another session. Review the latest version before saving.`; `Sign in again to save this document.` (`useBoluThread.ts:875-938`)

**Offline/reconnect banner**
- `You're offline`; `Reconnecting`; `Some messages could not be sent`; `Back online`; related detail and live-region text (`src/components/ai-assistant/chat/BoluOfflineBanner.tsx:45-72`).

Can the user tell failures apart? Mostly by text, not by structure: server 502/504 diagnostics, missing/expired session, and empty model reply each have distinct strings. A connection drop is least clear because a browser-level message such as `Failed to fetch` can pass through `Bolu could not complete this request: <raw error>` with no connection-specific label. No attempt count is shown anywhere in the chat error UI; model negotiation shows alternative models/countdown and automatic routing may show a routed-model notice, but not attempt numbers. There is no shared error code/category displayed to the user.

### B3. Raw Envelope Leakage - CONFIRMED

Path:
1. `parseStructuredOperationEnvelope` returns `{ hasOperation: true, error: 'Malformed structured operation JSON payload.' }` for malformed structured operation JSON (`src/lib/ai-assistant/bolu-operations.ts:2905-2933`, error at `:2930`).
2. `interpretBoluProposal` builds `errorMsg = "I received an operation proposal, but the structured payload was malformed:\n- " + envelope.error` and appends it to the model's original `finalText`: `${finalText}\n\n${errorMsg}` (`src/lib/ai-assistant/bolu-proposal-engine.ts:204-215`).
3. `bolu-generation.ts` saves that combined `finalText` as the assistant message (`src/lib/ai-assistant/bolu-generation.ts:350-402`).
4. `cleanAssistantProse` only strips fenced/raw blocks matching `bolu_operation` or `operationType` patterns (`src/components/ai-assistant/chat/assistant-chat-thread.tsx:47-66`). Malformed JSON or fences without those tokens stay visible.

This confirms the transcript case: the user can see `Malformed structured operation JSON payload` together with raw JSON text. Existing provider integration test expects `/payload was malformed/` (`src/tests/ai-assistant/bolu-live-provider-integration.test.js:159-227`), so the leakage is encoded in current behaviour, not a one-off UI glitch.

### B4. Truncated Streams - CONFIRMED

Partial streams can be saved as completed final assistant messages:
- Server stream wrapper finalizes on upstream `done` or a 25-second post-first-chunk timeout and always emits `data: [DONE]` (`api/bolu-chat.ts:231-370`).
- Provider adapters also emit `[DONE]` when the stream transform ends (`src/lib/ai-assistant/provider-adapters.ts:391-430`). There is no `finish_reason`/truncation check.
- Client transport treats any non-empty text on a completed stream as success (`src/lib/ai-assistant/bolu-transport.ts:110-133`).
- `runBoluGeneration` saves `finalText` with `status: 'completed'` (`src/lib/ai-assistant/bolu-generation.ts:350-402`), while only a thrown error takes the interrupted/partial branch (`:453-476`).

So a stream cut after "**Air and" can become the final saved assistant text with no incomplete marker. This confirms the transcript case at code level. The code only flags `isInterrupted` when an error is thrown after partial text, not when upstream ends early or the wrapper times out.

### B5. Large-Document Handling - CONFIRMED

- No maximum item count in `validateInvoiceItems`; the function accepts any non-empty array length (`src/lib/ai-assistant/bolu-operations.ts:612-709`).
- The only group item cap is `add-items`: 1 to 30 item descriptions (`bolu-operations.ts:847-850`).
- Chat output is capped at `CHAT_MAX_TOKENS = 1000` (`api/bolu-chat.ts:64`).
- Prompt/history input is bounded by a 64,000-character budget (`src/lib/ai-assistant/bolu-formatting.ts:78-108`).
- There is no chunking or continuation loop for long tables or long replies.

A 44-line RFQ is sent as one user message and answered in one model response (one completion capped at 1,000 output tokens), so truncation or dropped rows are expected at that size. No item-count limit prevents this.

### B6. Typed Consent - CONFIRMED (operator decision required)

- When a proposal is `pending_approval` and the cleaned user message passes `isBoluProposalConsent(clean)`, `useBoluThread.ts` calls `approveGate1Ref.current(activeProposal.opId)` and returns its result (`src/lib/ai-assistant/hooks/useBoluThread.ts:460-475`).
- `isBoluProposalConsent` accepts one-word affirmatives including `yes`, `yeah`, `sure`, `ok`, `fine`, and `proceed` (`src/lib/ai-assistant/bolu-commercial-state.ts:151-199`). The same branch exists in `bolu-runtime.ts:109-125`.
- It excludes messages with new figures, digits/currency, >80 characters, >8 words, or negative/change words, and Gate 2 remains explicit.

This is the current behaviour: a one-word "yes" approves Gate 1 for the pending proposal. It is flagged for the operator as an approval-rule decision, not changed in this audit.

### B7. Interpretation Gaps - PARTIAL

| Case | Current state | Evidence |
| :--- | :--- | :--- |
| Century Mining mismatch | Covered by current tests; prior fix remains represented. Tests assert columnar lists, markdown table rows with price/quantity/description, and invented-amount blocks are rejected or clarified. | `src/tests/ai-assistant/bolu-clerk-behaviour-fix.test.ts:128-220,400-474` |
| Solwood mismatch | Covered by current tests; capitalisation/spacing-only suggestions are skipped and the decision-card test exercises the Solwood case. No `Solwood` string remains in the `src/lib/ai-assistant` implementation. | `bolu-clerk-behaviour-fix.test.ts`; `src/tests/ai-assistant/bolu-decision-card.test.ts:86-180` |
| RFQ table shape from latest transcript (no price column, Unit column present) | NOT covered. Scratch test outside product tests produced a false billable line. | Scratch Bun test against repo modules, 2026-12-16 |

Scratch RFQ test details (file in `%TEMP%\bolu-audit-rfq`, deleted after use; no product tests changed):
- Input markdown table header: `| # | Description | Unit | Qty |` with 3 data rows and no price column.
- `parseMarkdownCommercialTable` returned `rows=0`, `lineIndexes=1` (separator line only), `rejected=0`.
- `parseCommercialList` returned `status=empty` with 4 raw pipe-string entries, all quantity 1, amount null.
- `extractSuppliedAmounts` returned `[1500000, 2500000]` from measurements `1.5mm` and `2.5mm`.
- `interpretBoluCommercialTurn` produced 1 billable line with description `"| | Description | Unit | Qty |"`, quantity 1, unit price `2500000`, supplied amount `2500000` as line price, no questions, and `readyForProposal=true`.

Cause: `parseMarkdownCommercialTable` requires quantity, unit price, amount, and description columns (`src/lib/ai-assistant/bolu-commercial-language.ts:329-380`), while `extractAmounts` treats `m` suffixes as millions after a decimal number (`src/lib/ai-assistant/bolu-commercial-state.ts:327-352`; measurement guard checks only `mm` when there is no suffix branch in the `m` suffix case). This is a real wrong-price risk, not just missing extraction.

### B8. Attachment Support - PARTIAL

- Composer: only a `<textarea>` and edit/send controls; no file input, paste-image handling, or upload state (`src/components/ai-assistant/chat/assistant-chat-composer.tsx:40-94`; `BoluChatWorkspace.tsx` has no attachment send path). The chat transport sends text messages only (`src/lib/ai-assistant/bolu-transport.ts`; `provider-adapters.ts`).
- `assistant-chat-attachments.tsx` only reads `metadata.attachments` from a persisted message and renders name/url/mime/size metadata (`src/components/ai-assistant/chat/assistant-chat-attachments.tsx:45-87`). It never sends image bytes or files to the model.
- Provider catalogue does not record vision capability: `ProviderCatalogueEntry` has protocol, auth, base URL, discovery, docs, model list, and region note but no vision/modality field (`src/lib/ai-assistant/provider-catalog.ts:22-38`). Routing capabilities are only `chat-completions`, `streaming`, `tools`, `json-mode`, and `system-prompt` (`src/lib/ai-assistant/routing/bolu-provider-catalog.ts:20-25`). No connection can be identified as vision-capable from this catalogue.
- Prompt guidance also states image upload is not available in chat (per prior code search of `bolu-prompt.ts`).

Answer: the composer does not send image data, and it does not send even a new filename to the model. Existing attachment metadata can be displayed on assistant messages, but there is no model vision path and no capability record to select a vision connection.

### B9. Decision Card and Proposal Card - PARTIAL

Last verification state:
- `docs/reports/bolu-chat/2026-12-16-dash-and-decision-card-affectui-fix.md` records 74 passing tests at HEAD `508bc60a`, typecheck 0, but explicitly says no runtime UI inspection or screenshots were taken. `docs/reports/bolu-chat/2026-12-16-decision-card-and-suggestions.md` reports 61 passing targeted tests and requires Vercel and Cloudzyro redeploys.
- Current source has `DecisionCard` rendered inside `composerZoneNode` above the composer for all four layout branches (`src/components/ai-assistant/chat/BoluChatWorkspace.tsx:910-960,987-1083`), with the multi-item status line above the card, numbered options, Recommended pill, Something else free-text, `1 of N` Previous/Next, Later, and header `Decisions (N)` reopen wiring (`src/components/ai-assistant/chat/DecisionCard.tsx`).
- Current verification report notes tests only, so still unseen on a real screen: status line placement above the card, one-item-at-a-time display, numbered options, Recommended pill, Something else flow, `1 of N` controls, Later plus header `Decisions (N)` reopen, placement above the composer in fold-closed/fold-open/tablet/desktop, per-option change copy, and proposal-card exclusion of decision items.

Classification is PARTIAL because the code and test assertions exist, but no runtime visual verification has been recorded for any of those screen states.

### B10. Deploy Status - PARTIAL (blocked by Git limit)

The hard limit allows only `git rev-parse HEAD` and `git status --short`; `git log` is not allowed in this audit. Therefore unpushed commits cannot be confirmed from this audit. This is a limitation, not a clean result.

What is confirmable from the allowed commands and prior reports:
- HEAD is `36a0788335e031d86ba9dcaf9a3e01d00da06c1`.
- Working tree has modified `src/components/document-peek/use-document-peek.ts` (client bundle, Vercel side) plus modified `docs/integrations/cloudzyro-deployment.md` and `scripts/cloudzyro-deploy.cjs` (deployment docs/script), and untracked client/test files listed in the header.
- Prior reports at HEAD `508bc60a` state that Bolu chat/decision-card client changes need a Vercel redeploy and `api/bolu-chat.ts`/server imports need a Cloudzyro redeploy (`docs/reports/bolu-chat/2026-12-16-decision-card-and-suggestions.md`). The current working tree does not show those Bolu files as modified, which means either they are already in HEAD or otherwise outside this status; without `git log` that cannot be resolved here.
- Deployment should be treated as blocked until someone allowed to run `git log` confirms unpushed commits and redeploy targets.

## Part C. Prioritised Plan

No item below was implemented. Each row gives the smallest change and the file it would touch.

| Priority | Weakness / decision | Smallest change | File(s) |
| :--- | :--- | :--- | :--- |
| Block | B3 raw malformed-envelope leakage into chat text | In the malformed-envelope branch, do not append the original `finalText`; return only a short user-safe error, and strip leftover fenced operation blocks in the renderer. Add a regression test for raw JSON leakage. | `src/lib/ai-assistant/bolu-proposal-engine.ts:204-215`; `src/components/ai-assistant/chat/assistant-chat-thread.tsx:47-66` |
| Block | B4 truncated stream saved as completed final message | Detect upstream completion/timeout separately from a clean finish (track finish reason or wrapper timeout), return an incomplete marker, and save partial text with interrupted/failed status plus Retry instead of `completed`. | `api/bolu-chat.ts:231-370`; `src/lib/ai-assistant/provider-adapters.ts:391-430`; `src/lib/ai-assistant/bolu-generation.ts:350-402` |
| Block | B7 RFQ table without price produces false billable price | Recognize pipe-table headers with Unit/Qty but no price column as an unpriced RFQ table, create description/unit/quantity rows with null price, ask for unit prices, and stop treating `2.5mm` as `2,500,000` (tighten suffix guard in `extractAmounts`). Add the scratch case as a product test. | `src/lib/ai-assistant/bolu-commercial-language.ts:329-380`; `src/lib/ai-assistant/bolu-commercial-state.ts:327-352` |
| Block | B6 one-word "yes" approves Gate 1 | Operator must decide the rule. If explicit typed consent is intended, document it and require a clearer phrase or confirm step; if not, remove the short-affirmative shortcut. No change made here. | `src/lib/ai-assistant/hooks/useBoluThread.ts:460-475`; `src/lib/ai-assistant/bolu-commercial-state.ts:151-199`; `src/lib/ai-assistant/bolu-runtime.ts:109-125` |
| Fix before next deploy | B1 empty reply and network drop have no automatic retry; retry counts vary | Add one bounded automatic retry for empty-stream/network failure in the transport/generation path and document the attempt count; keep the existing cap for server routing. | `src/lib/ai-assistant/bolu-transport.ts:85-133`; `src/lib/ai-assistant/bolu-generation.ts:453-476` |
| Fix before next deploy | B2 error states lack structured categories and attempt count | Map transport/server errors to a small typed category (`connection`, `server`, `session`, `empty`) and show a user-facing label plus attempt count on failed/interrupted messages; replace raw `Failed to fetch`. | `src/lib/ai-assistant/bolu-transport.ts`; `src/components/ai-assistant/chat/assistant-chat-thread.tsx:218-331` |
| Fix before next deploy | B5 44-line RFQ is sent in one 1,000-token response with no item cap | Add an explicit item-count limit for one response and batch/continue long RFQs (or raise the token cap only for structured document turns), with a clear truncation/continuation state. | `api/bolu-chat.ts:64`; `src/lib/ai-assistant/bolu-operations.ts:612-709`; `src/components/ai-assistant/chat/BoluChatWorkspace.tsx` |
| Fix before next deploy | B9 decision card still unseen on screen | No new layout code until a visual check is done. Capture four viewport classes and verify status line, numbering, Recommended, Something else, `1 of N`, Later/decisions reopen, and placement above the composer. | `src/components/ai-assistant/chat/DecisionCard.tsx`; `src/components/ai-assistant/chat/BoluChatWorkspace.tsx:910-1083` |
| Fix before next deploy (release gate) | B10 deploy status cannot be confirmed | Before any deploy, run the allowed release check outside this audit to confirm unpushed commits, then redeploy Vercel and Cloudzyro if Bolu/server files are in those commits. | Git/deployment process; prior report `docs/reports/bolu-chat/2026-12-16-decision-card-and-suggestions.md` |
| Defer | B8 no image data path; no vision capability record | Either state clearly in the composer that image/file upload is unavailable, or defer image support until OCR/vision is chosen. If adding it later, add an explicit vision capability field and send image parts to a vision connection. | `src/components/ai-assistant/chat/assistant-chat-composer.tsx`; `src/lib/ai-assistant/provider-catalog.ts:22-38`; `src/lib/ai-assistant/routing/bolu-provider-catalog.ts:20-25` |
| Defer | Indra adoption decision (Part A) | Do not embed yet. If printed-Latin OCR becomes a requirement, build a Web Worker prototype with `onnxruntime-web` and Tiny models, add an HTML-table-to-cell adapter, and benchmark on a mid-range Android phone. Resolve full-weight OpenRAIL-M threshold/API-competition terms before considering full Indra. | New Bolu OCR adapter/module (not created); `src/lib/ai-assistant/bolu-commercial-language.ts` table parser |

## Final Status

**Completed** - Part B items B1 to B9 are classified from current code/tests and scratch RFQ evidence. Part B10 is recorded as PARTIAL/blocked because the hard Git limit allows only `git rev-parse HEAD` and `git status --short`, so unpushed commits cannot be confirmed. No product code, tests, or existing reports were changed; scratch test files were deleted.
