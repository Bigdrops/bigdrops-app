# Bolu Regression Cases

**Status: Based on static code analysis and the Tecno invoice transcript supplied with the audit task. No historical conversations were available for validation (database access blocked by RLS). All cases are anonymised and represent hypothesised or representative failures.**

## Case 1: Tecno Invoice — Price Treated as Component Instead of Total (High severity)

### Original user intent
User requests repair work on a hostel 60kVA genset. States labour and transport are ₦35,000. Clarifies that ₦35,000 covers everything.

### Expected invoice
- Repair work on Hostel 60kVA Genset, including labour and transportation: ₦35,000.
- Total: ₦35,000.

### Observed behaviour (hypothesised from architecture)
Bolu has no price-role classification. `matchBoluIntent()` (bolu-capabilities.ts) uses regex keywords only and cannot distinguish "₦35,000 is the total" from "₦35,000 is labour only". The model may:
- Invent a separate zero-value repair line (fabricated information).
- Ask "Is ₦35,000 the total or just labour?" (excessive clarification — user already said it covers everything).
- Create two line items (labour: ₦35,000, transport: ₦35,000), doubling the total (poor business reasoning).

### Expected response characteristics
- Single line item: "Repair work on Hostel 60kVA Genset, including labour and transportation" at ₦35,000.
- Total: ₦35,000.
- No request for price confirmation.

### Failure categories
- Poor business reasoning
- Excessive clarification
- Unsupported assumptions
- Incorrect deliverable

### Root cause hypothesis
Intent extraction is lexical (regex-only), not semantic. No price-role classifier exists in `bolu-capabilities.ts` or `bolu-commercial-language.ts`. The model receives raw text without structured annotations (e.g., "this amount is the document total").

### Confidence
Medium — derived from code inspection; not validated against actual user data.

---

## Case 2: Context Lost on Page Reload (High severity)

### Original user intent
User begins building an invoice in Bolu: client name, items, prices discussed over 5–10 turns. User refreshes the page or navigates away and returns.

### Expected behaviour
Conversation history is restored; user can continue from where they left off.

### Observed behaviour (hypothesised from architecture)
`bolu-runtime.ts` holds conversation state in a module-level `let state` variable (line 66). No per-turn write to `public.bolu_messages` is visible in the runtime, reducer, or transport code. On reload, `state` is `null`, so `createBoluConversationState()` creates a fresh state with only the welcome message.

### Expected response characteristics
- Previous messages and assistant responses are visible after reload.
- Active proposal (if any) is restored.
- User does not need to repeat client name, items, or prices.

### Failure categories
- Context loss
- Conversation state failure
- Task abandonment

### Root cause hypothesis
The conversation persistence schema (`bolu_conversations`, `bolu_messages`) exists with RLS, but the client runtime was not wired to write messages to it. No `supabase.from('bolu_messages').insert()` call was found in `bolu-runtime.ts`, `bolu-reducer.ts`, or `bolu-transport.ts`.

### Confidence
High — direct code inspection confirms absence of message-write calls.

---

## Case 3: Early Context Forgotten After ~24 Turns (Medium severity)

### Original user intent
User has an extended document-authoring conversation (20+ turns): client, items, prices, corrections, presentation preferences.

### Expected behaviour
Bolu retains all agreed facts throughout the conversation.

### Observed behaviour (hypothesised from architecture)
`bolu-provider.ts` sets `MAX_MESSAGES = 24` and `MAX_TOTAL_LENGTH = 64000`. `validateBoluProviderRequest()` rejects requests exceeding these limits. `bolu-runtime.ts` line 192 sends `buildProviderMessages(current.messages)` — the full in-memory history — to the provider. Once >24 messages, older turns are truncated.

### Expected response characteristics
- Turn-1 facts (e.g., "client is Tecno Power Solutions") are still referenced at turn 30.
- No repeated requests for information already supplied early in the conversation.

### Failure categories
- Context loss
- Excessive clarification

### Root cause hypothesis
Hard message cap on the provider request. Older turns are dropped before the model sees them.

### Confidence
High — constants and validation logic are explicit in `bolu-provider.ts`.

---

## Case 4: Correction Treated as New Document (Medium severity)

### Original user intent
User opens a draft invoice, exchanges 3–4 non-document messages (e.g., "what's the VAT rate?", "show me outstanding invoices"), then sends a correction: "actually make the transport ₦20,000".

### Expected behaviour
Correction merges into the existing open draft; no new document created.

### Observed behaviour (hypothesised from architecture)
`isBoluDocumentOperationTurn()` (bolu-prompt.ts line 129) checks only the last 2 assistant messages for `BOLU_OPERATION_MARKER` (`"bolu_operation"|"operationType"|Gate 1|Gate 2`) and last 3 user messages for `BOLU_WRITE_INTENT`. If the last assistant message was a plain text answer (not a proposal envelope), the marker is absent. The correction may be treated as a fresh document creation request.

### Expected response characteristics
- Correction applied to the existing draft.
- Proposal shows before/after for transport: ₦X → ₦20,000.
- No new document number created.

### Failure categories
- Correction handling failure
- Instruction conflict
- Context retrieval failure

### Root cause hypothesis
Sliding window for document-operation detection is too narrow (2 assistant + 3 user messages). No persistent `hasActiveDraft` flag survives non-document turns.

### Confidence
Medium — derived from `isBoluDocumentOperationTurn()` logic in `bolu-prompt.ts`.

---

## Case 5: Excessive Clarification for Simple Document Creation (Medium severity)

### Original user intent
User: "Create an invoice for Sun & Shield Power Solutions with rear crankshaft oil seal ₦120,000, engine oil ₦105,000, and machinist service ₦40,000."

### Expected behaviour
Bolu proposes a single invoice with the three line items and asks for Gate 1 approval.

### Observed behaviour (hypothesised from architecture)
`matchBoluIntent()` sees write verbs ("create") and returns `null` — no capability-based facts hydrated. `matchBoluWriteContext()` resolves the client hint ("Sun & Shield Power Solutions") via `searchBoluClients`. If the client is ambiguous or not found, Bolu asks which client. If the client is found but item details are incomplete (missing quantity or unit_price for any item), `validateInvoiceItems()` rejects and Bolu asks for each missing field separately, potentially across multiple turns.

### Expected response characteristics
- Single clarification turn at most (for missing/ambiguous info only).
- Complete proposal with all supplied items.
- No repeated requests for information already supplied.

### Failure categories
- Excessive clarification
- Intent misinterpretation

### Root cause hypothesis
No batching of missing-info requests. Each validation failure triggers a separate clarification turn. Write verbs block capability-based fact hydration, so the model must rely on `resolveOperationFacts()` which may not capture all needed fields in one pass.

### Confidence
Medium — derived from `matchBoluIntent()` and `validateInvoiceCreateInput()` logic.

---

## Case 6: Mid-Stream Provider Failure Unrecoverable (Medium severity)

### Original user intent
User requests a document operation; Bolu begins streaming a response.

### Expected behaviour
If the provider fails mid-stream, user can retry or regenerate without losing the request context.

### Observed behaviour (hypothesised from architecture)
`api/bolu-chat.ts` documents pre-first-token failover only. `bolu-transport.ts` consumes the SSE stream once; on empty response it throws "Bolu returned an empty response." No stream buffering or retry logic exists.

### Expected response characteristics
- On provider failure: option to regenerate from the last known good state or retry the full request.
- No loss of partial generation.

### Failure categories
- Tool execution failure
- Error recovery failure

### Root cause hypothesis
SSE stream is consumed once with no buffer. Failover is locked after first token (`api/bolu-chat.ts` documentation).

### Confidence
High — documented in `api/bolu-chat.ts` source comments.

---

## Case 7: Two-Gate Friction Causes Task Abandonment (Low severity)

### Original user intent
User wants a simple invoice created quickly.

### Expected behaviour
Minimal friction: describe → approve → done.

### Observed behaviour (hypothesised from architecture)
Two-gate approval is mandatory: Gate 1 (approve proposal) + Gate 2 (confirm save). `bolu-operations.ts` `BoluOperationContract` requires `gate1Required: true` and `gate2Required: true`. Minimum 4 turns: describe → proposal → Gate 1 approve → Gate 2 confirm.

### Expected response characteristics
- Option to collapse Gate 1+Gate 2 for simple, low-risk documents.
- Or single confirmation for straightforward creation.

### Failure categories
- Task abandonment
- Unnecessary confirmation

### Root cause hypothesis
Mandatory two-gate flow applies uniformly regardless of document complexity or risk.

### Confidence
High — type definitions confirm mandatory gates.

---

## Evaluation Criteria for Each Case

| Criterion | Definition |
|-----------|------------|
| Intent recognized correctly | Bolu identifies the deliverable (invoice, quotation, read query) without confusing descriptions with separate billable items. |
| Context retained | Information supplied in earlier turns is used without re-asking. |
| Corrections handled | A user correction replaces the earlier assumption; no duplicate document created. |
| Clarification minimal | At most one focused clarification turn; no repeated requests for already-supplied info. |
| No fabrication | Bolu does not invent line items, prices, clients, or totals. |
| Task completed | The requested deliverable is produced in the correct format with preserved information. |
| Error recovery | On failure, Bolu offers a clear retry/regenerate path without losing context. |
