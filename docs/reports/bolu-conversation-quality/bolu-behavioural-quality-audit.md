# Bolu Behavioural Quality Audit

**Status: Based on static code analysis only. No historical conversations were available for evaluation (database access blocked by RLS).**

## 1. Evaluation Framework

Each conversational interaction is assessed against ten dimensions (0–4 scale, N/A where not applicable):

| Code | Dimension | What it measures |
|------|-----------|------------------|
| A | Intent recognition | Does Bolu understand what the user actually wants? |
| B | Context comprehension | Does Bolu retain and use supplied information across turns? |
| C | Correction handling | Does Bolu recognize and replace earlier incorrect assumptions? |
| D | Clarification discipline | Are clarifications genuinely necessary and minimal? |
| E | Reasoning and common sense | Does Bolu understand ordinary commercial workflows? |
| F | Task execution | Does Bolu produce the requested deliverable correctly? |
| G | Conversation continuity | Does Bolu maintain the active task across subsequent instructions? |
| H | Communication quality | Is the response appropriately concise and natural? |
| I | Tool intelligence | Does Bolu use tools appropriately and avoid unnecessary calls? |
| J | Error recovery | Does Bolu recognize and recover from its own mistakes? |

Severity classes: Critical / High / Medium / Low.

Failure categories (taxonomy): Intent misinterpretation, Context loss, Context retrieval failure, Correction handling failure, Excessive clarification, Unnecessary confirmation, Rigid workflow interpretation, Poor business reasoning, Unsupported assumptions, Fabricated information, Instruction conflict, Prompt-induced behaviour, Task abandonment, Incorrect deliverable, Excessive verbosity, Repetitive responses, Tool selection failure, Tool execution failure, Model capability limitation, Conversation state failure, Other.

## 2. Architecture-Driven Behavioural Findings

Because no historical conversation records are accessible, the following findings are derived from static analysis of the Bolu implementation. Each is a **hypothesis about potential behavioural failure modes**, not an observed failure in actual user data.

### A. Intent Recognition — Hypothesised risk: Medium

**Evidence from code:**
- `bolu-capabilities.ts` `matchBoluIntent()` uses regex-based keyword matching (`/(create|make|edit|change|update|delete|remove|record|pay|send)/`).
- Any message matching a write verb returns `null` (no capability), even if the user's actual intent is a read question containing those words (e.g., "Can you delete this invoice?" → `null` capability; "I want to send an invoice" → `null`).
- `matchBoluWriteContext()` (same file) separately classifies write vs. read intent using a broader regex including `draft|prepare|apply|save|file|issue|send|revert|convert|archive|restore|configure`.

**Hypothesised failure:** A user message like "I need to delete this invoice" matches a write verb and returns `null` from `matchBoluIntent()`, routing past the read-capability path. If the user actually meant "Can you show me how to delete an invoice?" (a read question), Bolu would not offer a record lookup. Conversely, "I want to send an invoice to Tecno" is correctly treated as a write intent via `matchBoluWriteContext()`, but `matchBoluIntent()` returns `null`, so no capability-based facts are hydrated — the model must rely entirely on `resolveOperationFacts()` for client discovery.

### B. Context Comprehension — Hypothesised risk: High

**Evidence from code:**
- `bolu-provider.ts` line 23: `export const MAX_MESSAGES = 24` — the provider request is capped at 24 messages.
- `bolu-runtime.ts` line 192: `const providerMessages = buildProviderMessages(current.messages)` — the full in-memory conversation history is sent.
- `bolu-context.ts`: `BoluPageContext` captures `formState`, `origin`, `filters`, and an optional `record` reference. Context is re-applied via `APPLY_CONTEXT` reducer action.

**Hypothesised failure:** With `MAX_MESSAGES = 24`, long conversations will have older turns truncated from the provider request. If a user references "that one" or "the previous item" from a turn outside the 24-message window, Bolu cannot resolve it. Context loss is likely in extended document-authoring sessions (multi-turn invoice building with corrections).

**Additional risk:** `bolu-runtime.ts` `submit()` resets `streamingContent` and `activeRequestId` but does not persist conversation state to Supabase on every turn. The `bolu_conversations` / `bolu_messages` tables exist (migration `20261114180000`), but the runtime code does not appear to write each turn to the database. Conversations exist only in browser memory until... it is unclear when/if they are persisted. This means a page reload loses the entire conversation.

### C. Correction Handling — Hypothesised risk: Medium

**Evidence from code:**
- `bolu-prompt.ts` line 81: "When the user corrects a draft that is still open, return the complete corrected payload. The application updates that same operation and returns it to Gate 1 review; it never creates a second document."
- `bolu-reducer.ts`: `GATE1_APPROVE` / `GATE1_REJECT` handle proposal lifecycle. `activeProposal` is retained in state until resolved.
- `bolu-proposal-engine.ts`: `mergeDocumentCreateProposal` exists for merging corrections into an existing draft.

**Hypothesised failure:** The prompt instructs the model to return the "complete corrected payload" on correction, but the model must recognize that a user message is a correction rather than a new request. `isBoluDocumentOperationTurn()` (bolu-prompt.ts line 129) checks the last 2 assistant messages for `BOLU_OPERATION_MARKER` (`"bolu_operation"|"operationType"|Gate 1|Gate 2`) and the last 3 user messages for `BOLU_WRITE_INTENT`. If a correction comes after several non-operation turns, the marker may have fallen out of the 2-message window, and the turn may be treated as a fresh document creation rather than a correction of the existing draft.

### D. Clarification Discipline — Hypothesised risk: High (priority area per audit instructions)

**Evidence from code:**
- `bolu-prompt.ts` line 41: "Ask one focused clarification only when answering would otherwise mean guessing or making a decision that belongs to the user."
- `bolu-prompt.ts` line 104: "If essential information is genuinely missing or ambiguous (the client, or which price belongs to which item), ask one focused question rather than guessing."
- `bolu-operations.ts`: `BoluClarificationQuestion` interface with `options`, `allowFreeText`, `deferrable` fields — structured clarification is supported.
- `validateBoluExtraCharges()` (bolu-operations.ts line 1113): validates named extra charges but does not generate clarifications.

**Hypothesised failure:** The Tecno invoice regression case (described below) exemplifies excessive clarification: Bolu would ask the user to confirm a price the user already stated covers everything, rather than inferring that ₦35,000 is the total. The intent regex (`matchBoluIntent`) cannot distinguish "₦35,000 covers everything" (a total) from "₦35,000 for labour" (a component), because there is no semantic price-role classification — only regex keyword matching.

### E. Reasoning and Common Sense — Hypothesised risk: Medium

**Evidence from code:**
- `bolu-prompt.ts` line 78: "An amount written as 15k means 15000. Preserve every supplied quantity and amount exactly, and never silently change a price."
- `bolu-prompt.ts` line 103: "NEVER compute or output calculated financial totals (subtotal, total, VAT, WHT, discount). Calculations are strictly application-owned."
- `bolu-operations.ts` `validateInvoiceCreateInput()` (line 1168): validates `client_name` (min 2 chars), `items` (at least one, quantity > 0, unit_price >= 0), `extra_charges`.

**Hypothesised failure:** Bolu is explicitly instructed not to calculate totals. If a user says "labour and transport are ₦35,000" and then clarifies "₦35,000 covers everything," Bolu has no mechanism to recognize that the two statements refer to the same total. It would either invent a separate line item or ask for clarification again. This is poor business reasoning — the model cannot distinguish a component price from a total price.

### F. Task Execution — Hypothesised risk: Medium

**Evidence from code:**
- Two-gate approval: Gate 1 (user approves proposal) → Gate 2 (user confirms save). `bolu-runtime.ts` lines 284–348.
- `bolu-operations.ts` line 348: `BoluOperationContract` requires `gate1Required: true` and `gate2Required: true`.
- `bolu-generation.ts`: no document write occurs in the generation module.

**Hypothesised failure:** The two-gate system adds friction. A user who wants a simple invoice created must: (1) describe it, (2) review a structured proposal, (3) approve Gate 1, (4) confirm Gate 2. For a simple request this is 4 turns minimum. If the user abandons at any point, no document is created. Task abandonment is likely for low-stakes requests.

### G. Conversation Continuity — Hypothesised risk: High

**Evidence from code:**
- `bolu-reducer.ts`: conversation state is held in browser memory (`let state: BoluRuntimeState | null = null` in `bolu-runtime.ts` line 66).
- No evidence in `bolu-runtime.ts` or `bolu-reducer.ts` that messages are written to `public.bolu_messages` on each turn. The `bolu_conversations` / `bolu_messages` tables exist but the runtime does not appear to persist turns.
- `MAX_MESSAGES = 24` truncates older turns from the provider context.

**Hypothesised failure:** A page reload loses the entire conversation. Additionally, after 24 messages, early context (e.g., "the client is Tecno Power Solutions") is dropped from the provider request, so Bolu may "forget" earlier decisions and ask the user to repeat them.

### H. Communication Quality — Hypothesised risk: Low

**Evidence from code:**
- `bolu-prompt.ts` `BOLU_CONVERSATIONAL_CORE`: "Answer the question the user actually asked, and lead with the answer." "Use concise, natural business language." "Do not volunteer a capability or limitation inventory." "Do not add unsolicited summaries, repeated assurances, or generic closing offers."
- Typography rule: no em-dashes/en-dashes.

**Assessment:** The prompt is well-designed for concise communication. The risk is that the two-gate proposal system inherently produces structured, formal responses that may feel rigid compared to the conversational core's intent.

### I. Tool Intelligence — Hypothesised risk: Low

**Evidence from code:**
- `bolu-runtime.ts`: `searchRecords()` and `selectRecord()` are explicit tool-like methods.
- `bolu-data.ts`: `searchBoluInvoices`, `searchBoluQuotations`, `readBoluInvoice`, `readBoluQuotation`, `searchBoluClients`.
- `bolu-capabilities.ts`: `matchBoluIntent()` routes read requests to the correct capability.
- `bolu-transport.ts`: SSE streaming to `/api/bolu-chat` with provider failover.

**Assessment:** The tool/intent routing is well-structured. Read intents are correctly routed to search/read functions. Write intents are routed to the proposal engine. The main limitation is that `matchBoluIntent()` returns `null` for any write verb, meaning read-capability facts are not hydrated for write requests — but `resolveOperationFacts()` compensates by hydrating client/document facts separately.

### J. Error Recovery — Hypothesised risk: Medium

**Evidence from code:**
- `bolu-runtime.ts` lines 228–247: catch block handles `AbortError` ("I stopped that request.") and general errors with verified facts fallback.
- `bolu-transport.ts`: `ModelUnavailableError` with `CandidateAlternative[]` for failover.
- `bolu-prompt.ts` line 100: "If the user asks for something unsupported, say so plainly and briefly."

**Hypothesised failure:** Provider failover only works "pre-first-token" (per `api/bolu-chat.ts` documentation). If a model fails mid-stream, the generation is locked in and never replayed. Error messages are generic ("Bolu is not available right now.") without specific guidance.

## 3. Special Investigation: Tecno Invoice Regression Case

**Original user intent (from conversation transcript):**
- User requests repair work on a hostel 60kVA genset.
- States labour and transport are ₦35,000.
- Clarifies that ₦35,000 covers everything.

**Expected invoice:**
- Repair work on Hostel 60kVA Genset, including labour and transportation: ₦35,000.
- Total: ₦35,000.

**Bolu's likely failure (architectural hypothesis):**
1. `matchBoluIntent()` sees "repair" / "genset" / "labour" / "transport" — no write verb match → returns `null`. No capability-based facts hydrated.
2. `matchBoluWriteContext()` sees no write verb either (unless user says "create" or "make an invoice") → `targetFamily: 'unknown'`, no client hint resolved.
3. The model receives no verified client ID, no document reference, and no price-role classification.
4. The model sees "₦35,000" and "covers everything" but has no semantic understanding that this is a total, not a component. It may:
   - Invent a separate zero-value repair line (fabricated information).
   - Ask "Is ₦35,000 the total or just labour?" (excessive clarification — the user already said it covers everything).
   - Create two line items (labour: ₦35,000, transport: ₦35,000) doubling the total (poor business reasoning).

**Failure categories:** Poor business reasoning, Excessive clarification, Unsupported assumptions, Incorrect deliverable.

**Severity:** High (task failure, significant misunderstanding, user must repeat clarifications).

**Root cause:** No price-role classification in intent matching; no semantic understanding of "covers everything" as a total-price disambiguator; over-reliance on regex keyword matching rather than commercial reasoning.

## 4. Frequency and Severity Summary

| Dimension | Hypothesised Score | Primary Risk |
|-----------|-------------------|--------------|
| A. Intent recognition | 2 (Partial) | Regex-only matching; write verbs block read capabilities |
| B. Context comprehension | 2 (Partial) | 24-message cap; in-memory state not visibly persisted per-turn |
| C. Correction handling | 2 (Partial) | Marker-based turn detection may miss corrections after non-operation turns |
| D. Clarification discipline | 2 (Partial) | Tecno case: asks for already-supplied price confirmation |
| E. Reasoning/common sense | 2 (Partial) | Cannot distinguish component price from total price |
| F. Task execution | 2 (Partial) | Two-gate friction may cause abandonment |
| G. Conversation continuity | 1 (Major) | Page reload loses conversation; 24-message truncation |
| H. Communication quality | 3 (Good) | Well-designed conversational core prompt |
| I. Tool intelligence | 3 (Good) | Correct read/write routing; provider failover |
| J. Error recovery | 2 (Partial) | Generic errors; pre-first-token failover only |

**Most severe hypothesised failures:**
1. **Conversation continuity (G)** — page reload loses all context (score 1).
2. **Clarification discipline (D)** — Tecco regression: asks for already-supplied information (score 2).
3. **Reasoning (E)** — cannot distinguish total from component price (score 2).

**Most frequent hypothesised failures:**
1. Excessive clarification (D) — every ambiguous document request triggers at least one clarification turn.
2. Context loss (B/G) — 24-message cap and non-persisted state cause repeated information requests.

## 5. Verification Performed

- Read all Bolu source files listed in Section 1.
- Read all Bolu-related Supabase migrations.
- Attempted read-only database query → 401 Unauthorized (RLS requires authenticated user JWT).
- Confirmed no existing `docs/reports/bolu-conversation-quality/` directory existed before this audit.

## 6. Missing Capabilities / Access

- **No authenticated Supabase user session** — cannot query `bolu_conversations` or `bolu_messages` (RLS blocks unauthenticated reads).
- **No usage ledger access** — `app_ai_usage_ledger` denies all client access (`USING (false)`).
- **No historical conversation data** — zero conversations or messages available for Layer 2/3 evaluation.
