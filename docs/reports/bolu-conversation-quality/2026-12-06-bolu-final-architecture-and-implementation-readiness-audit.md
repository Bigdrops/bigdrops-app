# Bolu Final Architecture and Implementation-Readiness Audit

**Date:** 2026-12-06
**Type:** Read-only audit and implementation-readiness assessment
**Subject:** Bolu AI assistant (invoices and quotations only)
**Design baseline:** `docs/reports/bolu-conversation-quality/bolu-conversational-intelligence-architecture-design.md`
**Overall verdict:** **NOT READY** (see §14)

---

## 1. Executive verdict

**NOT READY.** The core architecture is sound in its ownership boundaries: proposals are built and persisted through `Calculations.ts`; the prompt forbids model arithmetic; Gate 1 updates only conversation/draft state; tenant and message access is guarded by RLS; and document creation has a durable `operation_id` idempotency guarantee. Those are real strengths, not rhetorical ones.

However, the mandatory two-gate approval requirement is **not enforced end-to-end**, and the approved commercial model is **not implemented**:

- There is no immutable proposal version or content hash. Both approvals are status flags on a mutable message row, and `opId` deliberately survives corrections. A late Gate 2 confirmation can therefore act on a proposal version other than the one it was issued for (F-01).
- `/api/bolu-save` accepts a client-supplied proposal whose `status` is already `approved_pending_save` and never verifies that Gate 1 or Gate 2 actually occurred (F-02).
- The ₦35,000 Tecno ambiguity has no deterministic representation: there is no `suppliedTotal`, amount role, provenance, or reconciliation against `Calculations.ts`. The model alone decides whether 35k is a line, a component, or a total (F-03). The four-turn regression does not exist.
- A new same-family invoice request while a draft is open is merged into the old draft because `opId` is retained (F-04).
- There is no committed task state and no suspended lifecycle; proposal state lives only on a message row (F-05).
- Modification idempotency is a read-check plus an in-process Set, not a durable unique constraint, so concurrent Gate 2 requests across serverless instances can apply a modification twice (F-06).

**Readiness distinctions:**

| Dimension | Verdict | Basis |
|-----------|---------|-------|
| Design readiness | **READY** | The approved design baseline is internally complete as a design. This audit does not re-open it. |
| Implementation readiness | **NOT READY** | High-severity approval-integrity and commercial-model gaps remain (F-01 to F-06). |
| Release readiness | **NOT READY** | Same blockers, plus missing regression coverage (F-13). |

No additional general audit cycle is recommended. Follow-up work should be scoped to the conditions in §13 and only reopened by genuinely new evidence.

---

## 2. Scope and limitations

### 2.1 What was inspected

- Repository governance: `AGENTS.md`.
- Live chat path: `src/components/ai-assistant/BoluAssistantProvider.tsx`, `src/components/ai-assistant/chat/BoluChatWorkspace.tsx`, `src/lib/ai-assistant/hooks/useBoluThread.ts`, `src/lib/ai-assistant/hooks/types.ts`, `src/lib/ai-assistant/bolu-generation.ts`, `src/lib/ai-assistant/bolu-thread-actions.ts`.
- Secondary runtime: `src/lib/ai-assistant/bolu-runtime.ts`, `src/lib/ai-assistant/bolu-reducer.ts` (via runtime behaviour), `src/components/ai-assistant/AssistantSheet.tsx`.
- Interpretation and validation: `src/lib/ai-assistant/bolu-proposal-engine.ts`, `src/lib/ai-assistant/bolu-operations.ts`, `src/lib/ai-assistant/bolu-prompt.ts`, `src/lib/ai-assistant/bolu-commercial-language.ts`, `src/lib/ai-assistant/bolu-capabilities.ts`.
- Persistence and calculation: `src/lib/ai-assistant/bolu-document-service.ts`, `src/lib/Calculations.ts`, `src/domain/invoice/types.ts`.
- Server boundaries: `api/bolu-chat.ts`, `api/bolu-save.ts`, `src/lib/ai-assistant/bolu-auth.ts`, `src/lib/ai-assistant/bolu-provider.ts`.
- Database contracts: `supabase/migrations/20261114180000_bolu_conversation_persistence.sql`, `supabase/migrations/20261118120000_bolu_operation_idempotency.sql`, `supabase/migrations/20260809070000_invoice_composite_transactions.sql`.
- Tests under `src/tests/ai-assistant/` by inventory, with targeted reading of the gate, persistence, commercial and auth suites.

### 2.2 Limitations

- **No production access.** No live Bolu conversation, provider, deployment, or hosted database was observed. Static code inspection is not proof of production behaviour.
- **No database access.** Hosted RLS state and data were not inspected. Migration files are evidence of intended policy, not of deployed policy.
- **No tests were run.** `package.json:10` defines `test` as the critical suite only; the Bolu suites are not part of it. Running individual mocked unit files would not establish integration guarantees, so no test result is claimed.
- **No code, schema, migration, configuration, or docs outside this report were changed.**
- **Historical conversation access remains unavailable.** The previously recorded HTTP 401/RLS limitation is not treated as evidence that data does not exist.
- **UNKNOWN items are labelled as such**, not resolved by assumption.

### 2.3 New evidence contributed by this audit

Previous reports established the broader conversation-quality concerns. This audit adds: a traced persistence/acknowledgement path through `useBoluThread.ts`; the absence of proposal version binding; the server save endpoint's trust in client-supplied approval status; the absence of the commercial amount model; the unconditional draft merge across tasks; the modification-path idempotency gap; and a coverage map of what the existing tests actually assert.

---

## 3. Approved requirements used as audit criteria

These are **DECISION** items from the task and repository governance, not reinterpreted here.

| # | Requirement | Source | Audit criterion |
|---|-------------|--------|-----------------|
| R1 | Bolu supports invoices and quotations only | Task §1; `AGENTS.md` | No expanded document families in the Bolu path |
| R2 | Gate 1: user reviews and approves the proposal | Task §1 | Proposal is surfaced for review; approval is explicit |
| R3 | Gate 2: user explicitly authorizes saving | Task §1 | Save requires a separate explicit confirmation |
| R4 | Neither gate may be merged, bypassed, removed, or made implicit | Task §1 | No alternate path can persist a document without both approvals |
| R5 | `Calculations.ts` is authoritative; Bolu must not compute or write computed financial fields | Task §1; `AGENTS.md:28` | All computed amounts originate from the application engine, at preview and persistence |
| R6 | No implicit document saves | Task §1 | Gate 1 writes no business document |
| R7 | Preserve Supabase Auth, tenant boundaries, RLS, `canWrite` | Task §1 | Authorization and tenant scope enforced at read and write boundaries |
| R8 | Preserve BIGDROPS/bigdrops identifiers | `AGENTS.md:7` | No unauthorized rename |
| R9 | The architecture design is the baseline, not proof of implementation | Task §1 | Design statements are not treated as implementation evidence |

---

## 4. Verified current architecture and runtime call path

### 4.1 Two chat implementations exist

**OBSERVATION:** The live chat surface and a second, in-memory runtime are both instantiated from `BoluAssistantProvider`.

Live document path (verified by imports and callers):

```
AppShell
  └─ BoluAssistantProvider
       ├─ createBoluRuntime(...)                      [secondary runtime]
       └─ BoluChatWorkspace
            └─ useBoluThread                          [live chat]
                 ├─ resolveBoluFacts / runBoluGeneration
                 │    ├─ sendBoluProviderRequest → POST /api/bolu-chat
                 │    └─ interpretBoluProposal
                 │         ├─ validateInvoiceCreateInput / validateInvoiceModifyInput
                 │         └─ buildDocumentCreateProposal → computeAuthoritativeTotals
                 ├─ approveGate1 / rejectGate1 / confirmGate2Save / cancelGate2Save
                 └─ confirmGate2Save
                      ├─ POST /api/bolu-save (when VITE_API_URL is configured)
                      └─ or persistInvoiceCreation / persistInvoiceModification /
                         persistQuotationModification / persistAdvanceInvoiceConfig
                           └─ computeAuthoritativeTotals / computeDocument → Calculations.ts
```

**Evidence:** `src/components/app/AppShell.tsx:23,321,405`; `src/components/ai-assistant/BoluAssistantProvider.tsx:4,29-36,71-76`; `src/components/ai-assistant/chat/BoluChatWorkspace.tsx:15,287-306`; `src/lib/ai-assistant/hooks/useBoluThread.ts:27-28,190-229,591-812`; `src/lib/ai-assistant/bolu-generation.ts:169-452`; `src/lib/ai-assistant/bolu-proposal-engine.ts:106-407`; `src/lib/ai-assistant/bolu-document-service.ts:552-812,1310-2029`.

### 4.2 Ownership of state

| State | Owner | Durability | Evidence |
|-------|-------|------------|----------|
| Conversation and message rows | Supabase `bolu_conversations`, `bolu_messages` | Durable when the write commits | `supabase/migrations/20261114180000_bolu_conversation_persistence.sql:47-260` |
| Proposal payload and status | `bolu_messages.proposal_payload` | Durable per message row, no version field | `src/lib/ai-assistant/hooks/types.ts:108,118-119,134-135` |
| Active proposal / active message id | React hook state (`useBoluThread`) | Memory only; restored from the last pending/approved proposal on load | `hooks/useBoluThread.ts:59-60,85-110` |
| Streaming buffer, abort controller | React refs | Memory only | `hooks/useBoluThread.ts:63-65` |
| Runtime conversation state (secondary path) | Module-level `let state` inside `createBoluRuntime` | Memory only | `bolu-runtime.ts:65-77` |
| Executed-operation cache | Module-level `Set` | Process lifetime only; the DB unique index is the durable create guarantee | `bolu-document-service.ts:67-74` |
| Provider routing / credentials | Server (`api/bolu-chat.ts`, admin client) | Server-side | `api/bolu-chat.ts:72-83,449-462` |

### 4.3 Isolation

- **OBSERVATION:** `bolu_messages` and `bolu_conversations` RLS is scoped to the conversation owner and workspace membership (`20261114180000_bolu_conversation_persistence.sql:130-248`), with `anon` revoked (`253-260`).
- **OBSERVATION:** `/api/bolu-chat` authenticates the bearer token and re-verifies a client-supplied tenant against workspace membership (`api/bolu-chat.ts:72-83,122-143`).
- **OBSERVATION:** `/api/bolu-save` authenticates the token, resolves the tenant schema server-side, and writes through a user-scoped tenant client so `auth.uid()` is populated in the RPC (`api/bolu-save.ts:36-65,76-98,128-188`).
- **OBSERVATION:** Tenant document RPCs independently enforce `has_entity_permission(..., auth.uid(), ...)` (`supabase/migrations/20260809070000_invoice_composite_transactions.sql:56-61`).

### 4.4 Duplicate or competing sources of truth

1. **Two runtimes.** `bolu-runtime.ts` implements an in-memory submit/approve/save state machine (`65-356`), while `BoluChatWorkspace` uses `useBoluThread`. `AssistantSheet` (the runtime's natural UI) has no render site in `src`. `DashboardAssistant` and the floating action button use only `open` from `useBoluAssistant` (`DashboardAssistant.tsx:5`; `BoluFloatingActionButton.tsx:35`). The secondary runtime is therefore best classified **possibly unused for chat**, not proven dead.
2. **Proposal state in two places.** The DB message row and the hook's `activeProposal` can diverge; every mutation updates both separately (`hooks/useBoluThread.ts:453-464`, `744-774`).
3. **Gate status inside the mutable proposal payload.** There is no separate approval record (`bolu-operations.ts:349-363`).

### 4.5 Differences from the approved design

| Design element | Implementation | Status |
|----------------|----------------|--------|
| Four-role commercial model (`commercialScope`, `suppliedTotal`, document representation, calculated) | Not present; items and charges only | **UNKNOWN/absent** |
| Amount provenance, interpreted role, validation | Not present | **UNKNOWN/absent** |
| `proposalVersion`, Gate 1/Gate 2 records | Not present; status flags only | **UNKNOWN/absent** |
| `suspended` stage and `suspendedFrom` | Not present | **UNKNOWN/absent** |
| Committed versioned task state | Proposal payload on a message row | **Partial** |
| Four guarantee levels and recovery authority | Partially implemented in write ordering; no task-state layer | **Partial** |
| Deterministic preservation vs model interpretation | Deterministic parsing exists; role/validation are model-only | **Partial** |
| `Calculations.ts` authority | Implemented in proposal build and persistence | **Implemented** |
| Gate 1 does not persist the business document | Implemented | **Implemented** |
| Both approvals bound to one proposal version | Not implemented | **UNKNOWN/absent** |

---

## 5. Message persistence and task-state findings

### 5.1 Guarantee levels as actually implemented

| Level | Implemented? | Evidence | Limitation |
|-------|--------------|----------|------------|
| Message received | Yes | Composer calls `submitMessage` (`BoluChatWorkspace.tsx:425-436`) | In-process only |
| Message durably stored | **Partial, user message yes** | User row insert is awaited, then `onAccepted` clears the composer (`hooks/useBoluThread.ts:288-303`; `BoluChatWorkspace.tsx:434-436`) | Assistant final row is awaited (`bolu-generation.ts:359-371`), but failure/stopped rows are best-effort (`212-263`) |
| Interpretation / task-state committed | **No separate record** | Proposal is written into `proposal_payload` on the assistant row (`bolu-generation.ts:345,364`) | No stage, ambiguity, provenance, or version record |
| Proposal committed | **Partial** | `proposal_payload` insert/update (`bolu-generation.ts:359-371`; `hooks/useBoluThread.ts:453-455,744-748`) | No immutable version or approval record |
| Business document persisted | Yes, with durable create idempotency | `bolu-document-service.ts:552-600,679-816`; unique `operation_id` index (`20261118120000_bolu_operation_idempotency.sql`) | Modification path is weaker (F-06) |

### 5.2 Findings

#### F-05 · No committed task state or suspended lifecycle
- **Severity:** High
- **Status:** Verified
- **Evidence:** Task state is the proposal payload on a message row (`hooks/types.ts:108,118-119`; `bolu-generation.ts:359-371`). No Bolu task-state field named `taskState`, `proposalVersion`, `suspended`, or `suspendedFrom` exists in `src/lib/ai-assistant` (search); unrelated uses of "suspend" exist in guidance/audio code. Reload restores only the last pending/approved proposal (`hooks/useBoluThread.ts:85-110`), capped at 100 messages (F-10).
- **Impact:** Stage, ambiguity, provenance, suspension, and approval history cannot be restored. The design's continuity and suspension requirements are unmet. Raw messages cannot deterministically replace the missing interpretation.
- **Required action:** Decide where authoritative committed task state lives (§12), persist it with version and supporting message/output references, and implement suspension per the design.

#### F-07 · Proposal payload updates are last-write-wins
- **Severity:** Medium
- **Status:** Verified
- **Evidence:** Every proposal mutation updates by row id only, with no version predicate: `hooks/useBoluThread.ts:453-455,505-507,565-569,744-748,823-827,863-868,936-941`.
- **Impact:** Two tabs or a stale client can overwrite a newer approval, correction, or cancellation. No conflict is detected.
- **Required action:** Add an optimistic concurrency predicate (version/hash) and reject stale writes.

#### F-08 · Save-success bookkeeping can fail silently
- **Severity:** Medium
- **Status:** Verified
- **Evidence:** After a successful document save, the proposal status update failure is only logged (`hooks/useBoluThread.ts:743-772`); the server route does the same (`api/bolu-save.ts:260-273`).
- **Impact:** The document is saved but the durable proposal row can remain `approved_pending_save`. For creation, `operation_id` replay prevents a duplicate; for modification the outcome is an "already executed" error or a repeat attempt. UI and database disagree.
- **Required action:** Make the status transition part of the durable outcome or reconcile by `operation_id` read-back; report partial success explicitly.

#### F-09 · Assistant/proposal persistence failures are swallowed
- **Severity:** Medium
- **Status:** Verified
- **Evidence:** Failure/stopped assistant rows log warnings only (`bolu-generation.ts:212-263`). Clearing a superseded proposal also logs only (`380-392`). The catch path can fail to persist the failed turn (`405-447`).
- **Impact:** The user can lose the proposal or see two live proposals after a failed clear; reload shows incomplete state.
- **Required action:** Persist status transitions durably, surface failure, and reconcile superseded proposals on reload.

#### F-10 · Reload is capped at 100 messages
- **Severity:** Medium
- **Status:** Verified
- **Evidence:** `hooks/useBoluThread.ts:85-89` (`.limit(100)`), ordered by `created_at`.
- **Impact:** Older turns and proposals disappear from the working history. Context continuity degrades in long conversations.
- **Required action:** Paginate or load by task/proposal anchor rather than only the last 100 rows.

#### F-12 · No durable idempotency for user message inserts
- **Severity:** Medium
- **Status:** Verified
- **Evidence:** `hooks/useBoluThread.ts:288-303` inserts the user row with no client turn id or unique constraint; `isStreaming` is a local guard (`234`).
- **Impact:** Double submission across tabs or after a client error can duplicate a user turn and cause duplicate generation.
- **Required action:** Carry a client-generated turn id and enforce uniqueness, or deduplicate before generation.

### 5.3 Recovery behaviour

- **OBSERVATION:** Reload reads persisted rows and restores the last pending/approved proposal (`hooks/useBoluThread.ts:85-110`). It does **not** reinterpret raw messages and does not deterministically rebuild interpretation.
- **OBSERVATION:** A failed generation persists a `failed`/`stopped` assistant row when possible (`bolu-generation.ts:212-263,405-447`), and regeneration starts a new generation rather than resuming the interrupted stream (`16.2` design; `bolu-generation.ts:340-371`).
- **UNKNOWN:** Whether the hosted deployment's actual persistence ordering matches the code; no production evidence is available.

---

## 6. Conversation continuity and task ownership findings

### 6.1 What works

- **OBSERVATION:** Each conversation owns its messages; conversation list and restore are tenant-scoped (`hooks/useBoluConversations.ts:143-150,276-290`).
- **OBSERVATION:** Superseded turns are retained and excluded from the active branch (`bolu-generation.ts:151-166`; `hooks/useBoluThread.ts:93-97`).
- **OBSERVATION:** A correction to an open draft updates the same operation rather than creating a second document (`bolu-operations.ts:1871-1919`).
- **OBSERVATION:** Reconnect starts a new generation from persisted state; it does not claim stream resumption (`bolu-generation.ts:169-452`; design §16).

### 6.2 Findings

#### F-04 · A new same-family document request is merged into the open draft
- **Severity:** High
- **Status:** Verified
- **Evidence:** `bolu-proposal-engine.ts:248-263` treats any previous create-document draft in `pending_approval` or `approved_pending_save` as a correction and calls `mergeDocumentCreateProposal`. That function retains `opId`, `createdAt`, and merges/replaces client and items (`bolu-operations.ts:1881-1918`).
- **Impact:** "Now create an invoice for Acme" while a Tecno draft is open can mutate the Tecno draft. This is a task-ownership failure, not a continuation. Unrelated topics in the same thread also remain in the provider history (capped at 24 messages), with no task segmentation.
- **Required action:** Classify new-task vs continuation vs correction explicitly. Merge only on an explicit correction; otherwise start a new task and message branch.

### 6.3 Lifecycle coverage

| Lifecycle | Implemented? | Evidence |
|-----------|--------------|----------|
| New task | No distinct task identity | F-04 |
| Continuation | Implicit via merge | `bolu-proposal-engine.ts:248-263` |
| Correction | Yes, same operation | `bolu-operations.ts:1881-1918` |
| Topic change | No task boundary | Full history passed to generation |
| Suspended | **No** | No stage or field in source |
| Resumed | **No** task resume; only last proposal restored | `hooks/useBoluThread.ts:85-110` |
| Completed | Proposal `persisted`; document read-only by policy | `hooks/useBoluThread.ts:736-788` |
| Cancelled/abandoned | Gate 2 cancel sets `cancelled` (`814-845`); no abandonment lifecycle | F-15 |

### 6.4 State that exists only in memory or request context

- `activeProposal`, `activeProposalMessageId`, `isStreaming`, streaming buffer, abort controller (`hooks/useBoluThread.ts:59-65`).
- Secondary runtime `state` and `abortController` (`bolu-runtime.ts:65-77`).
- `executedOperationIds` Set (`bolu-document-service.ts:71`), process-local on the server.
- Per-request provider exclusion sets and controllers (`api/bolu-chat.ts:452-454,694-695`).

---

## 7. Commercial interpretation and calculation findings

### 7.1 What is implemented

- **OBSERVATION:** `Calculations.ts` is the calculation source in proposal construction (`bolu-operations.ts:1728-1776,1782-1832`) and in persistence (`bolu-document-service.ts:619-633,901,1972`). `computeDocument` is exported at `Calculations.ts:767`; `calculateDocument` at `141`.
- **OBSERVATION:** The model is forbidden to compute totals (`bolu-prompt.ts:46,103`), and create-payload validation strips computed fields, accepting only explicit commercial inputs (`bolu-operations.ts:1168-1244`).
- **OBSERVATION:** The deterministic commercial parser preserves supplied descriptions/amounts and pairs positional lists (`bolu-commercial-language.ts:110-121,162-180`).
- **OBSERVATION:** Proposal `computedTotals` are application-computed (`bolu-operations.ts:1822-1830`) and displayed by the UI (test evidence `bolu-canonical-persistence-and-context.test.js:306`).

### 7.2 Finding

#### F-03 · No commercial amount-role, provenance, or supplied-total reconciliation model
- **Severity:** High
- **Status:** Verified
- **Evidence:**
  - No `suppliedTotal`, `commercialScope`, `interpretedRole`, `includedActivities`, or amount validation exists in `src` (repository-wide search; only audit/document-field provenance is unrelated).
  - The parser parses amounts but assigns no role: a trailing amount becomes a line amount or positional price (`bolu-commercial-language.ts:110-121,162-180`).
  - The model receives raw/parsed evidence and may output `items`, `extra_charges`, `discount`, `workmanship`, `transportation`, `shipping` (`bolu-prompt.ts:69-70,90-104`). There is no rule requiring an explicit user-supplied discount.
  - Validation does not check for the same amount appearing in more than one of `items[]`, `extra_charges[]`, `workmanship`, `transportation`, or `shipping` (`bolu-operations.ts:1168-1244`).
  - No test mentions a supplied total, amount role, or the four-turn Tecno sequence.
- **Impact:** Turn 1 ("Labour and transport 35k") can be materialized immediately as a ₦35,000 line or split into repair/labour lines. A later "it's everything, 35k" can be satisfied by inventing a discount rather than reconciling. The same ₦35,000 can be double-represented as an item and a charge. The expected ambiguity preservation is not demonstrable.
- **Required action:** Persist the supplied assertion with provenance, source turn/message, interpreted role, and validation status; enforce a single billable home per amount; reconcile the assertion against the `Calculations.ts` result; never invent a discount or line to force agreement; add the four-turn regression.

### 7.3 Tecno four-turn reference

| Turn | Expected interpretation (design) | Implementation evidence | Status |
|------|----------------------------------|------------------------|--------|
| 1 · "Repair work on hostel 60kva genset / Labour and transport 35k" | 35k role unresolved; no billable line yet | No role model; parser yields a 35,000 amount attached to "Labour and transport"; the model may emit a line immediately | **Not supported deterministically** |
| 2 · "That's all." | Confirms no more items; role still unresolved | No amount-role state exists to remain open; the model decides from the prompt | **Not supported deterministically** |
| 3 · "It's everything. For 35k." | Establishes all-in | The model may express this as a line, a discount, or both; no reconciliation record | **Hypothesis / model-dependent** |
| 4 · "Bro everything together... It's a service invoice." | One service invoice, no split lines | Depends entirely on model output; no deterministic check | **Hypothesis / model-dependent** |

The audit cannot claim actual model behaviour without production conversations. What is verified is the **absence of the mechanism** that would make the distinction reliable and testable.

### 7.4 Financial integrity assessment

- No model-generated arithmetic or computed financial field was found in the Bolu path.
- The remaining financial-integrity risk is **compositional**, not arithmetic: overlapping amounts, invented discounts, and unreconciled supplied totals (F-03), plus modification replay (F-06).

---

## 8. Gate 1 / Gate 2 and document-persistence findings

### 8.1 What works

- **OBSERVATION:** Gate 1 approval updates only `bolu_messages.proposal_payload`; it does not touch `invoices` or `quotations` (`hooks/useBoluThread.ts:421-489`). Gate 1 is not a business-document write.
- **OBSERVATION:** Gate 2 requires `status === 'approved_pending_save'` (`hooks/useBoluThread.ts:591-602`; `bolu-document-service.ts:585-587`).
- **OBSERVATION:** Proposal expiry (15 minutes) is checked at Gate 1 and in persistence (`bolu-operations.ts:1803,2533-2535`; `bolu-document-service.ts:580,859,1332,2204`).
- **OBSERVATION:** Creation has durable replay protection via a partial unique index on `operation_id` (`bolu-document-service.ts:213-278,552-600`; migration `20261118120000`).
- **OBSERVATION:** Save failure restores an editable `approved_pending_save` proposal and reports the error (`hooks/useBoluThread.ts:790-809`).
- **OBSERVATION:** Persistence re-runs the authoritative calculation before writing (`bolu-document-service.ts:619-633`).

### 8.2 Findings

#### F-01 · No proposal version or content binding across the two gates
- **Severity:** High
- **Status:** Verified
- **Evidence:** `mergeDocumentCreateProposal` retains the same `opId` and `createdAt` across corrections (`bolu-operations.ts:1911-1918`). `approveBoluProposal` only sets `status: 'approved_pending_save'` (`1950-1981`). Gate 2 checks status and `opId`, not version or content (`hooks/useBoluThread.ts:591-602`). `isProposalStale` is expiry-only (`bolu-operations.ts:2533-2535`). No `proposalVersion` exists in the proposal type or message schema (`hooks/types.ts:108-135`).
- **Impact:** A Gate 2 action can persist a proposal other than the one it was rendered for. A stale tab can persist the older payload and overwrite a newer approved proposal's status; a same-tab stale handler can act on the newer proposal after re-approval. Approval audit cannot prove which content was approved.
- **Required action:** Add an immutable proposal version plus content hash; store it on both approval records; reject any Gate 1/Gate 2 action whose version/hash does not match the current proposal; enforce the same check in `/api/bolu-save`.

#### F-02 · The server save endpoint trusts client-supplied approval status
- **Severity:** High
- **Status:** Verified
- **Evidence:** `api/bolu-save.ts:107-121` reads `proposal` and accepts `status === 'approved_pending_save' || 'saving'` from the request body. It never reads a durable Gate 1/Gate 2 record or verifies a proposal hash. The server-side `canWrite` is hardcoded to `true` after a pre-flight check (`190-191`).
- **Impact:** An authenticated user with create/edit permission can POST a crafted proposal and persist a document without either gate. This violates R2/R3/R4 at the server boundary. It is not a cross-tenant escalation, because the tenant permission check and RPC/RLS still apply.
- **Required action:** Derive approval state server-side from durable records; verify the proposal version/hash; reject unverified saves. Do not trust `status` from the body.

#### F-06 · Modification idempotency is not a durable unique guarantee
- **Severity:** High
- **Status:** Verified
- **Evidence:** Modification replay protection reads `custom_fields.last_operation_id` / `applied_operation_ids` and checks an in-process Set (`bolu-document-service.ts:71-74,1359-1373`); the marker is written with the update (`2000-2006`). There is no database unique constraint for modification operations comparable to the invoice `operation_id` index.
- **Impact:** Two concurrent Gate 2 requests on different serverless instances can both pass the read-check and apply the same modification twice (for example, adding the same charge twice).
- **Required action:** Introduce a durable per-operation record or document-version guard for modifications, or serialize modifications on the document row.

#### F-15 · Gate 2 cancellation silently discards Gate 1
- **Severity:** Medium
- **Status:** Verified
- **Evidence:** `cancelGate2Save` writes `status: 'cancelled'` and clears the active proposal (`hooks/useBoluThread.ts:814-845`). The option where Gate 1 survives is not offered.
- **Impact:** A product decision (does Gate 1 survive?) is made implicitly by implementation. The design requires it to remain unresolved pending user approval.
- **Required action:** Record as an unresolved product decision and implement only after approval.

### 8.3 Stale-confirmation analysis

A stale Gate 2 confirmation **cannot** save a proposal that is still `pending_approval` because the status guard rejects it. It **can** persist a proposal version other than the current one because `opId` is unchanged and there is no version check: a stale tab can save the older payload over a newer approval, or a stale handler can act on the newer proposal after re-approval. That is the precise residual violation of R4.

### 8.4 Authorization at the save boundary

- Document RPCs enforce `has_entity_permission` with `auth.uid()` (`20260809070000_invoice_composite_transactions.sql:56-61`), which is the authoritative tenant authorization.
- The API pre-flight check is defence-in-depth only and fails open on error (F-14).
- Client `canWrite` is advisory; it is correctly sourced from `useAuthorization` (`BoluChatWorkspace.tsx:59,76-85`) but is not a security boundary.

---

## 9. Security and tenancy findings

### 9.1 Verified controls

| Control | Status | Evidence |
|---------|--------|----------|
| Supabase Auth on chat API | Verified | `api/bolu-chat.ts:72-83,390-393` |
| Tenant id re-verified against workspace membership | Verified | `api/bolu-chat.ts:122-143` |
| Auth on save API | Verified | `api/bolu-save.ts:36-51,76-82` |
| Tenant schema resolved server-side and pattern-checked | Verified | `api/bolu-save.ts:22,128-157` |
| DB-level tenant permission on document RPC | Verified | `20260809070000_invoice_composite_transactions.sql:56-61` |
| RLS on Bolu conversations/messages | Verified in migration source | `20261114180000_bolu_conversation_persistence.sql:130-248` |
| Provider credentials server-side | Verified | `api/bolu-chat.ts:449-462,682-690`; the client receives no key in the request contract |
| Client cannot inject a `system` role into provider messages | Verified | `bolu-provider.ts:52-122` accepts only `user`/`assistant` |
| Post-first-token failover lock | Verified | `api/bolu-chat.ts:214-344,799-804` |

### 9.2 Findings

#### F-14 · Pre-flight permission check fails open
- **Severity:** Medium
- **Status:** Verified
- **Evidence:** `api/bolu-save.ts:164-185` logs `permErr` or an exception and continues. `canWrite` is then `() => true` (`190-191`).
- **Impact:** A permission-service failure does not stop the request at the API layer. The DB RPC remains authoritative, so this is a defence-in-depth gap, not a proven bypass.
- **Required action:** Fail closed on permission-check error and pass a real authorization function.

#### F-16 · Admin message update is tenant-scoped, not conversation-owner-scoped
- **Severity:** Low
- **Status:** Verified
- **Evidence:** `api/bolu-save.ts:260-273` updates `bolu_messages` by id and `tenant_id` using the service-role client.
- **Impact:** A user in the same tenant who knows a message id could cause another user's message status to change. No cross-tenant path was found.
- **Required action:** Scope by conversation owner or verify the stored proposal hash before updating.

#### F-18 · Provider failover retries can duplicate generation attempts
- **Severity:** Informational
- **Status:** Verified
- **Evidence:** `api/bolu-chat.ts:708-789` retries the same connection once on transient failure, then switches; failed attempts are logged to the usage ledger. Attempt state (excluded connections/providers, controllers) is local to the request (`452-454,694-695`).
- **Impact:** Possible duplicate provider cost, not duplicate business documents: the endpoint is stateless and writes no task or document state. No shared mutable state was found through which a failed or quarantined provider could corrupt another provider's request.
- **Required action:** None for correctness; monitor cost if this pattern is frequent.

No cross-tenant write path was identified in the inspected source. Hosted RLS remains UNKNOWN because no database access was available.

---

## 10. Existing test and evaluation coverage

### 10.1 What the suite is

- The project `test` script runs only `src/tests/critical/*.test.js` (`package.json:10`). The Bolu suites are outside that script.
- Bolu tests mix behavioural unit tests with static source-text assertions and mocked Supabase builders. Examples: `bolu-commercial-and-gate-lifecycle.test.js:274-295` tests merge behaviour; `bolu-canonical-persistence-and-context.test.js:59-69` asserts source regex; `bolu-commercial-and-gate-lifecycle.test.js:316-326` asserts UI source strings.
- No test was executed for this audit.

### 10.2 Coverage against the required matrix

| Required area | Existing coverage | Effectiveness assessment |
|---------------|-------------------|--------------------------|
| Four-turn Tecno ambiguity sequence | **None** | Not covered |
| Commercial amount non-duplication | **None** for items vs charges vs fixed charges; extra-charge validation exists (`bolu-business-context-parity.test.js:76-88`) | Partial at best |
| Supplied-total reconciliation | **None** | Not covered |
| Correction and task ownership | Merge/correction unit tests (`bolu-commercial-and-gate-lifecycle.test.js:274-314`); no new-task distinction | Partial |
| Message persistence and recovery | Static assertions about `fetchMessages` (`bolu-interaction-hardening.test.ts:171-172`); no durability/ack test | Weak |
| Concurrent updates and idempotency | Create replay and 23505 tests (`bolu-persistence-integrity-remediation.test.js:168-292`); no modification concurrency test | Partial |
| Suspended/resumed state | **None** | Not covered |
| Gate 1/Gate 2 version binding | **None**; only expiry/status source assertions (`bolu-canonical-persistence-and-context.test.js:348-355`) | Not covered |
| Stale approval rejection | Expiry-only expectations (`bolu-advance-integrity.test.js:600,649`) | Partial |
| Save failure and duplicate-save prevention | Create replay covered; failure-path UI not covered | Partial |
| Tenant isolation and authorization | `bolu-auth.test.js` (helper-level), `server.test.ts:118-133` (401 on save route), RLS migration static | Partial; no integration RLS test |
| Calculation ownership | `computeAuthoritativeTotals` unit tests (`bolu-operations.test.js:241-243`; `bolu-business-context-parity.test.js:40-63`) | Good at unit level |

### 10.3 Finding

#### F-13 · Critical design regressions are untested; several tests are static source assertions
- **Severity:** Medium
- **Status:** Verified
- **Evidence:** Repository-wide search finds no test containing `proposalVersion`, `suspendedFrom`, `suppliedTotal`, `interpretedRole`, or `all-inclusive`. No four-turn Tecno test exists. Static regex tests are identified above.
- **Impact:** Passing tests would not detect the High findings in this audit. Green suites create false confidence. In particular, `bolu-canonical-persistence-and-context.test.js:348-355` treats expiry plus a status check as sufficient evidence that a stale Gate 2 cannot save, which encodes an incomplete expectation (expiry is not version binding).
- **Required action:** Add behavioural tests for the gap list in §13. Keep static tests as secondary checks, not evidence of runtime behaviour.

---

## 11. Findings classified by severity and evidence status

| ID | Finding | Severity | Status | Area |
|----|---------|----------|--------|------|
| F-01 | No proposal version/content binding across gates | High | Verified | Approval |
| F-02 | Save API trusts client-supplied approval status | High | Verified | Approval/Security |
| F-03 | No amount-role/provenance/supplied-total model | High | Verified | Commercial |
| F-04 | New same-family request merges into open draft | High | Verified | Task ownership |
| F-05 | No committed task state or suspended lifecycle | High | Verified | Persistence |
| F-06 | Modification idempotency is not durable under concurrency | High | Verified | Persistence |
| F-07 | Proposal updates are last-write-wins | Medium | Verified | Persistence |
| F-08 | Save-success bookkeeping can fail silently | Medium | Verified | Persistence |
| F-09 | Assistant/proposal persistence failures swallowed | Medium | Verified | Persistence |
| F-10 | Reload capped at 100 messages | Medium | Verified | Persistence |
| F-11 | Two competing Bolu runtimes | Medium | Verified | Architecture |
| F-12 | No durable idempotency for user messages | Medium | Verified | Persistence |
| F-13 | Critical regressions untested; static tests | Medium | Verified | Tests |
| F-14 | Pre-flight permission check fails open | Medium | Verified | Security |
| F-15 | Gate 2 cancellation silently discards Gate 1 | Medium | Verified | Approval |
| F-16 | Admin message update not owner-scoped | Low | Verified | Security |
| F-17 | Fire-and-forget metadata writes | Low | Verified | Persistence |
| F-18 | Provider failover retries can duplicate generation | Informational | Verified | Provider |
| F-19 | Positive controls implemented | Informational | Verified | Integrity |

No **Critical** finding was established. The High findings are sufficient to block readiness under the task's definition.

### 11.1 Positive controls (F-19)

- Authoritative calculation at proposal build and persistence (`bolu-operations.ts:1728-1832`; `bolu-document-service.ts:619-633`).
- Model total prohibition and computed-field stripping (`bolu-prompt.ts:46,103`; `bolu-operations.ts:1216-1243`).
- Gate 1 writes no business document (`hooks/useBoluThread.ts:421-489`).
- Durable create idempotency (`bolu-document-service.ts:213-278,552-600`).
- User message inserted before composer acknowledgement (`hooks/useBoluThread.ts:288-303`; `BoluChatWorkspace.tsx:434-436`).
- Tenant RLS and RPC permission checks (migration sources cited above).

---

## 12. Implementation recommendations (PROPOSAL)

Ordered by risk reduction. Each requires separate approval; none is authorized by this audit.

1. **Approval integrity first.**
   - Add an immutable `proposalVersion` and content hash to the proposal record.
   - Store `gate1Approval` and `gate2Confirmation` with that version/hash.
   - Reject any approval or save whose version/hash does not match the current proposal.
   - Enforce the same check in `/api/bolu-save`; derive status server-side from durable records.
2. **Make save authorization fail closed.**
   - Treat a permission-check error as a denial in the API.
   - Pass the real authorization result to the document service.
3. **Commercial amount model.**
   - Persist the supplied amount with provenance, source turn/message, interpreted role, and validation status.
   - Enforce one billable home per amount across items, extra charges, and fixed charges.
   - Reconcile against `Calculations.ts`; surface disagreement; never invent a discount to force agreement.
4. **Task ownership.**
   - Distinguish new task, continuation, and correction before merging.
   - Do not merge a new same-family request into an open draft by default.
5. **Committed task state and suspension.**
   - Resolve the state-location and schema decisions (§13), then persist stage, ambiguities, approvals, and `suspendedFrom`.
   - Keep raw messages as evidence, not as a deterministic replacement for committed interpretation.
6. **Durable modification concurrency.**
   - Add a per-operation record or document-version guard so concurrent Gate 2 requests cannot double-apply.
7. **Optimistic concurrency for proposal rows.**
   - Update with a version predicate and reject stale writes.
8. **Regression suite.**
   - Add behavioural tests for the four-turn Tecno sequence, amount non-duplication, supplied-total reconciliation, new-task vs correction, suspension/resume, Gate version binding, stale Gate 2, save failure, modify concurrency, and Gate 1 non-persistence of the business document.
9. **Consolidate the runtime.**
   - Designate `useBoluThread` or `bolu-runtime` as the single chat runtime; remove or clearly quarantine the other.

---

## 13. Unresolved product decisions

These require user approval before implementation. No option is selected by this audit.

| # | Decision | Options and implications | Owner |
|---|----------|--------------------------|-------|
| D1 | Does Gate 1 survive Gate 2 cancellation? | **Yes:** faster re-save, less review. **No:** safer, more friction. The current code chooses "No" silently (F-15). | Product owner |
| D2 | Where does authoritative committed task state live? | Existing message metadata, a new task-state table, or another durable store. Depends on the verified persistence path. | Product + data architecture |
| D3 | Is the existing `bolu_conversations`/`bolu_messages` schema sufficient? | If yes, reuse. If no, a migration is required and needs separate authorization. | Data architecture |
| D4 | Is the existing `bolu_messages` persistence path's guarantee acceptable? | It persists messages and proposal payloads; it does not provide committed task state or version binding. | Product + engineering |
| D5 | Should the commercial model be implemented as designed, or should the product requirement be narrowed? | Implementing it is the only way to make the Tecno distinction deterministic and testable. | Product owner |
| D6 | What is the evaluation baseline? | No baseline scores exist; a baseline sprint may precede release gates. | Product + QA |

---

## 14. Implementation-readiness verdict

**NOT READY.**

- **Design readiness:** READY. The design baseline is complete and internally consistent; this audit does not re-open it.
- **Implementation readiness:** NOT READY. F-01 to F-06 are High-severity blockers. The mandatory approval controls are not enforced end-to-end, and the approved commercial model is absent.
- **Release readiness:** NOT READY. In addition to the blockers, the critical regressions are untested (F-13).

**Conditions to move to READY WITH CONDITIONS or READY:**

1. Proposal version/hash binding enforced at both gates and at the server save boundary (F-01, F-02).
2. Permission checks fail closed (F-14).
3. Amount role/provenance/reconciliation implemented or the product requirement explicitly narrowed (F-03).
4. New-task vs correction distinction implemented (F-04).
5. Committed task state and suspension implemented after D2/D3 resolution (F-05).
6. Durable modification concurrency control (F-06).
7. Behavioural regression coverage for the critical paths (F-13).
8. D1-D6 decided and recorded.

This verdict does **not** authorize implementation. It also does not recommend another general audit cycle; only the conditions above require scoped follow-up, and only new evidence discovered during authorized implementation should justify reopening the investigation.

---

## 15. Verification performed and not performed

### Performed

- Read `AGENTS.md` and relevant source modules listed in §2.1.
- Traced imports and callers from `AppShell` to the live chat hook and from the hook to proposal interpretation and document persistence.
- Inspected both the client and server save paths, including authorization, tenant scoping, idempotency, stale checks, and calculation calls.
- Inspected the Bolu RLS and idempotency migrations.
- Inventoried and targeted-read the Bolu test suites and mapped their coverage.
- Cross-checked the design baseline claims against implementation evidence and did not treat the design as proof.
- Compared Git state at the start and end of the audit.

### Not performed

- No code, test, schema, migration, configuration, or documentation outside this report was modified.
- No tests were run. `package.json:10` covers only the critical suite; individual Bolu tests are mocked/static and would not prove integration guarantees.
- No typecheck, build (`bun run build` is prohibited), deploy, migration, or environment mutation.
- No production database, provider, Vercel, or hosted RLS access.
- No historical conversation access; the previous HTTP 401/RLS limitation was not bypassed.
- No secrets were read or reproduced.

---

## 16. Git-state and attribution notes

**Initial Git state (captured before the audit):**

```
 M src/components/app/AppShell.tsx
 M src/hooks/useInvoiceEditableState.ts
 M src/lib/designLabPreviews.ts
 M src/pages/InvoiceFormPage.tsx
?? .perch/mcp.json.bak
?? .sidebar-lab-harness/
?? docs/integrations/GEMINI.md
?? docs/reports/bolu-conversation-quality/
?? docs/reports/general/2026-12-05-panelo-sidebars-add-investigation.md
?? src/components/design-lab/sidebar-lab/
?? src/pages/SidebarLabExperiment.tsx
```

**Final Git state:** unchanged in tracked files. The only addition by this task is this report inside the already-untracked `docs/reports/bolu-conversation-quality/` directory.

- No staging, commit, push, stash, reset, checkout, clean, or discard was performed.
- Pre-existing modified and untracked work was preserved.
- Attribution: all listed pre-existing entries are not task outputs. This report is the sole authorized output.
- No application code, tests, schemas, migrations, configuration, environment variables, or production state were changed.
