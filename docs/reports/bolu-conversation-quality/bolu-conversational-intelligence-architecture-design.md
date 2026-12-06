# Bolu Conversational Intelligence Architecture Design

**Status: Completed — design-only report; final correction pass applied.**

**Authorisation boundary:** This is a design document only. It proposes changes but implements none. No application code, database schema, migration, provider configuration, or production infrastructure has been modified. All proposals are marked `PROPOSAL` and require separate user approval before implementation.

---

## 1. Executive summary

Bolu is the conversational assistant inside BOURXE (formerly BIGDROPS), a business operations platform for Nigerian SMEs. Its current architecture is fundamentally sound in its separation of concerns: the model interprets user intent and proposes structured document operations; deterministic application code owns validation, calculation, authorisation, persistence, and the two-gate approval workflow. `Calculations.ts` is the financial source of truth, and Bolu is explicitly instructed never to compute financial totals itself.

The audit (`docs/reports/bolu-conversation-quality/`) identified recurring behavioural weaknesses, all consistent with the current implementation:

- **Context survival unverified** — runtime conversation state is held in memory; a `bolu_messages` persistence path exists in `useBoluThread.ts`, but its acknowledgement ordering, task-state recovery, and reload guarantees are UNKNOWN.
- **Early context forgotten after ~24 turns** — `MAX_MESSAGES = 24` caps the provider request history.
- **Amount ambiguity** — the first Tecno message ("Labour and transport 35k") does not by itself establish whether ₦35,000 is a total, a component charge, or another allocation. The architecture must preserve uncertainty until the user's clarification resolves it.
- **Corrections treated as new documents** — operation-marker detection uses a narrow sliding window (last 2 assistant + last 3 user messages).
- **Post-first-token provider failures unrecoverable** — failover is pre-first-token only.
- **Excessive clarification** — no batching of missing-info requests; no commercial-relationship reasoning to disambiguate totals vs components.

This design proposes a minimal, bounded architecture that preserves the existing two-gate approval and calculation-integrity requirements while adding: (1) a structured conversational task state that survives beyond a short message window, (2) deterministic intent and amount-provenance tracking to reduce ambiguous financial interpretations, (3) persistence and resumption of conversation history, (4) provider/streaming resilience with idempotency, and (5) an outcome-and-trajectory evaluation system. It deliberately avoids multi-agent orchestration, vector databases, dynamic graphs, and per-response evaluator calls — none are justified by the evidence.

---

## 2. Scope and binding requirements

### In scope
- Invoice and quotation workflows only (Bolu's current documented scope). No expansion to purchase orders, CSRs, waybills, or other document families.
- Conversational intent resolution, commercial reasoning, conversational state, context/memory strategy, clarification policy, workflow/control flow, tool and security boundaries, persistence/recovery, provider/streaming resilience, evaluation/regression, observability/privacy.

### Binding product requirements (decisions, not open questions)

| Requirement | Source | Design implication |
|-------------|--------|--------------------|
| Bolu supports invoice and quotation workflows only | Task §4 | Architecture must not expand document scope |
| Two distinct gates: preview → explicit approval/save | Task §4 | Neither gate may be removed, merged, bypassed, or made implicit. No implicit save. |
| `Calculations.ts` is the financial source of truth | AGENTS.md §24 | Bolu must not independently calculate or invent computed financial fields |
| Preserve Supabase Auth, tenant boundaries, RLS, `canWrite` | Task §4 | No bypassing authentication or RLS; preserve BIGDROPS/bigdrops identifiers |
| Design-only; no repository/database/infrastructure changes | Task §8 | All proposals marked `PROPOSAL`, require separate approval |
| Two-gate workflow is not a defect to collapse | Task | May propose clearer preview/approval UX, but not gate removal or merging |

---

## 3. Evidence reviewed and verification limitations

### Evidence classified per task §3

| Evidence | Classification | Location |
|----------|---------------|----------|
| Root AGENTS.md governance | OBSERVATION | `AGENTS.md` |
| Five existing audit reports | OBSERVATION | `docs/reports/bolu-conversation-quality/` |
| Bolu source implementation | OBSERVATION | `src/lib/ai-assistant/*.ts`, `api/bolu-chat.ts` |
| Supabase migrations (conversation persistence, retention, usage ledger) | OBSERVATION | `supabase/migrations/*.sql` |
| GEMINI.md architectural reference | REFERENCE | `docs/integrations/GEMINI.md` |
| Tecno ₦35,000 invoice transcript | OBSERVATION (supplied case) | Task attachment / regression case 1 |

### Verification limitations (documented, not concealed)

- **No historical conversation data accessible.** RLS requires an authenticated user JWT; the read-only REST query returned HTTP 401. Zero conversations or messages were available for Layer 2/3 evaluation. All behavioural findings remain hypotheses derived from static code analysis.
- **No production deployment access.** Cannot observe live Bolu behaviour, model in production, or real user message frequencies.
- **No baseline scores.** Per task §7.I, no invented baseline scores; a baseline-establishment method is described instead.
- **Persistence claim is an OBSERVATION with qualification.** The inspected client runtime (`bolu-runtime.ts`, `bolu-reducer.ts`) holds state in a module-level `let state` variable and shows no per-turn `bolu_messages` write in the inspected code paths. The server API (`api/bolu-chat.ts`) logs usage to `app_ai_usage_ledger` but does not visibly store message content in the inspected code. It is UNKNOWN whether persistence occurs elsewhere (e.g., a serverless function or backend path not inspected). Per task §5, this absence of a visible write must not be interpreted as proof that no persistence exists anywhere — only that it is not visible in the inspected implementation paths. In this correction pass, a `bolu_messages` read/write path was additionally observed in `src/lib/ai-assistant/hooks/useBoluThread.ts`; its acknowledgement ordering, durability guarantees, and task-state coverage have not been verified and remain UNKNOWN.
- **Tecno first-turn ambiguity is OBSERVATION from the supplied transcript.** The first message ("Labour and transport 35k") does not by itself establish whether ₦35,000 is a total, a component charge, or another allocation. This uncertainty is not resolved by "That's all."; it is resolved only by the user's subsequent clarification ("It's everything. For 35k.").

---

## 4. Current architecture map (verified from source)

### 4.1 Call path: user message → response

```
Client (BoluAssistantProvider / BoluChatWorkspace)
      │
      ▼
bolu-runtime.ts createBoluRuntime().submit(text)
      ├─► matchBoluIntent(clean, context)          [bolu-capabilities.ts]
      │     └─ regex write-verb match → null capability for write verbs
      ├─► if !capability: resolveOperationFacts(...)   [bolu-data.ts]
      │     └─ client hint, document ref, supplier hint hydration
      ├─► if capability: read/search business records   [bolu-data.ts]
      ├─► buildProviderMessages(current.messages)   [bolu-transport.ts]
      │     └─ capped at MAX_MESSAGES = 24          [bolu-provider.ts]
      ├─► sendBoluProviderRequest(...)              [bolu-transport.ts]
      │     └─ POST /api/bolu-chat (SSE stream)
      │           ├─ pre-first-token failover only  [api/bolu-chat.ts]
      │           └─ post-first-token lock-in       [api/bolu-chat.ts]
      ├─► interpretBoluProposal(rawText)            [bolu-proposal-engine.ts]
      │     ├─ parseStructuredOperationEnvelope
      │     ├─ validateInvoiceCreateInput / validateInvoiceModifyInput
      │     ├─ snapshot resolution (readBoluModifySnapshot)
      │     └─ client resolution
      ├─► dispatch RESULT (proposal or text)
      └─► Gate 1 approve / Gate 2 confirm save      [bolu-runtime.ts]
            └─ persistInvoiceCreation / persistInvoiceModification
                  [bolu-document-service.ts]
```

### 4.2 Key architectural elements (OBSERVATION)

| Element | Location | Behaviour | Confidence |
|---------|----------|-----------|------------|
| Conversation state | `bolu-runtime.ts` line 66, `bolu-reducer.ts` | In-memory `let state`; no visible per-turn DB write in inspected paths | High |
| Provider message cap | `bolu-provider.ts` lines 23-26 | `MAX_MESSAGES = 24`, `MAX_TOTAL_LENGTH = 64000` | High |
| Intent matching | `bolu-capabilities.ts` lines 24-44 | `matchBoluIntent()` regex; returns null for write verbs | High |
| Write-context classification | `bolu-capabilities.ts` lines 143-168 | `matchBoluWriteContext()` broader write-verb regex | High |
| Document-operation detection | `bolu-prompt.ts` line 129 | `isBoluDocumentOperationTurn()`; last 2 assistant + last 3 user messages | High |
| Two-gate contract | `bolu-operations.ts` line 348 | `gate1Required: true`, `gate2Required: true` | High |
| Calculation prohibition | `bolu-prompt.ts` line 103 | Model must not compute financial totals | High |
| Financial source of truth | `src/lib/Calculations.ts` | `computeDocument()` — application-owned | High |
| Persistence schema | `supabase/migrations/20261114180000_bolu_conversation_persistence.sql` | `bolu_conversations`, `bolu_messages` with RLS | High |
| Retention | `supabase/migrations/20261116120000_bolu_conversation_retention.sql` | 10-active cap, 48-hour grace, scheduled cleanup | High |
| Usage ledger | `supabase/migrations/20261115170000_bolu_usage_ledger.sql` | `app_ai_usage_ledger`; client access denied | High |

### 4.3 What is NOT in the current implementation (OBSERVATION, scoped to inspected code)

- No conversational task state separate from raw message history in the inspected runtime.
- No price-role classification (total vs component vs deposit) in the inspected source.
- No structured missing-info batching in the inspected source.
- No conversation persistence write path visible in the inspected runtime files (`bolu-runtime.ts`, `bolu-reducer.ts`, `bolu-transport.ts`). A `bolu_messages` read/write path exists in `useBoluThread.ts` (observed separately); whether it covers this runtime and what guarantees it provides is UNKNOWN.
- No post-first-token streaming resilience in the inspected code.
- No evaluation suite for conversational behaviour (`src/tests/` has none for Bolu conversation).

---

## 5. Behavioural failure analysis

Derived from the existing audit reports and static source analysis. All are hypotheses (not observed in real user data) unless marked OBSERVATION.

| # | Failure | Severity | Evidence basis | Classification |
|---|---------|----------|----------------|----------------|
| F1 | Context lost on page reload / navigation | High | Runtime state is in memory; a separate `bolu_messages` path exists in `useBoluThread.ts` but reload/recovery guarantees are UNKNOWN | HYPOTHESIS (code observation; behaviour unverified) |
| F2 | Early context forgotten after ~24 turns | High | `MAX_MESSAGES = 24` provider cap | High |
| F3 | ₦35,000 amount treated as unambiguous total on first Tecno turn | High | First message alone does not establish total vs component; no provenance tracking | HYPOTHESIS |
| F4 | Correction treated as new document | Medium | Narrow operation-marker window (2+3 messages) | HYPOTHESIS |
| F5 | Excessive clarification turns | Medium | No batching of missing-info; no commercial-relationship reasoning | HYPOTHESIS |
| F6 | Mid-stream provider failure unrecoverable | Medium | Pre-first-token failover only | High |
| F7 | Two-gate friction → abandonment risk | Low-Medium | Mandatory gates for all document ops | OBSERVATION (product requirement, not defect) |
| F8 | Mechanical/rigid responses | Low | Two-gate proposal structure vs conversational core | HYPOTHESIS |

### Tecno acceptance case (task §5.A)

User messages:
1. "Write invoice for tecno / Repair work on hostel 60kva genset / Labour and transport 35k"
2. "That's all."
3. "It's everything. For 35k."
4. "Bro everything together. What's the difference between generator repair and labour. It's a service invoice."

**Amount ambiguity must be preserved until turn 3:**

| Turn | Message | Effect on amount interpretation | Clarification state |
|------|---------|--------------------------------|---------------------|
| 1 | "Write invoice for tecno / Repair work on hostel 60kva genset / Labour and transport 35k" | ₦35,000 is recorded as a user-supplied amount with an **unresolved commercial role**. It could be the complete service price, a labour+transport component, or another allocation. No billable line is created yet. | `CLARIFYING`; `amountRole` ambiguity open |
| 2 | "That's all." | Confirms there are no further items to add. It does **not** resolve whether ₦35,000 is the total. | `CLARIFYING` remains active; no proposal |
| 3 | "It's everything. For 35k." | Establishes ₦35,000 as the all-in amount covering repair work, labour, and transportation. | `amountRole` resolved; `PROPOSING` |
| 4 | "Bro everything together. What's the difference between generator repair and labour. It's a service invoice." | Reinforces that this is **one service invoice**, not separate repair, labour, and transport lines. No new amount is introduced. | `PROPOSING` → preview ready for Gate 1 |

**Correct final interpretation (after turn 3 clarification):**
- Customer: Tecno
- Service: Repair work on Hostel 60kVA Genset
- Labour and transportation are included in the service amount (single service line)
- Billable amount: ₦35,000, represented once
- The user's "35k covers everything" is stored as a supplied-total assertion about that same ₦35,000, not as an additional line, charge, or total
- `Calculations.ts` produces the preview's calculated totals; the supplied assertion is reconciled against them
- No invented split between repair and labour
- No unnecessary clarification once clarified
- Generate a preview, then wait for approval before saving

**Why current behaviour fails (hypothesised):** `matchBoluIntent()` returns `null` for any write verb, so no capability-based fact hydration occurs for a write-framed request. `matchBoluWriteContext()` may not resolve "tecno" as a client hint without a stronger write signal. No amount-role tracking exists to record that ₦35,000 was stated without a confirmed role. The model receives raw text without structured commercial annotations and may invent a separate line item or ask for price confirmation before the user has clarified.

---

## 6. Root-cause assessment (verified causes vs hypotheses)

### Verified causes (high confidence, directly in source)

| # | Cause | Evidence |
|---|-------|----------|
| V1 | Runtime conversation state is in-memory in the inspected runtime; no per-turn write to `bolu_messages` visible in those files | `bolu-runtime.ts` line 66 `let state`; no `supabase.from('bolu_messages').insert()` in inspected runtime/reducer/transport (a separate path exists in `useBoluThread.ts`; guarantees UNKNOWN) |
| V2 | Provider request capped at 24 messages / 64,000 chars | `bolu-provider.ts` lines 23-26; `validateBoluProviderRequest()` |
| V3 | Intent matching is regex-based (`matchBoluIntent`) | `bolu-capabilities.ts` lines 24-44 |
| V4 | Two-gate approval mandatory (`gate1Required: true`, `gate2Required: true`) | `bolu-operations.ts` line 348 |
| V5 | Model prohibited from computing financial totals | `bolu-prompt.ts` line 103 |
| V6 | Provider failover pre-first-token only | `api/bolu-chat.ts` comment block lines 11-14 |

### Hypothesised causes (medium confidence)

| # | Cause | Why not verified |
|---|-------|------------------|
| H1 | No amount-provenance tracking → Tecno regression | No such tracking exists in source, but behavioural impact not observed in real data |
| H2 | Narrow operation-marker window → corrections as new documents | Logic exists, but correction-to-new-document conversion not observed |
| H3 | Mid-stream provider failure unrecoverable → lost partial output | Failover contract documented, but mid-stream behaviour not tested |
| H4 | Page reload loses conversation | In-memory state observed, but actual user reload behaviour not measured |

### Root causes NOT supported by evidence (rejected)

- **"The model is bad at math"** — Rejected. The model is explicitly prohibited from computing totals; this is a design choice, not a model deficiency.
- **"Bolu needs multiple agents"** — Rejected. GEMINI.md §2: "Do not build a graph merely because a system is described as agentic." One agent with narrow tools is sufficient for invoice/quotation scope.
- **"Bolu needs a vector database"** — Rejected. GEMINI.md §9: "Do not put all memory into one vector store." No demonstrated need for semantic memory; structured facts suffice.
- **"Replace regex with LLM intent classification entirely"** — Rejected. GEMINI.md §5: "Use deterministic routing when the option set is closed and the signal is already present in structured data." Regex has a role for closed write-verb sets.
- **"Persistence is definitively absent"** — Rejected. A `bolu_messages` read/write path exists in `useBoluThread.ts`; whether it provides durable acknowledgement ordering, task-state recovery, and reload continuity is UNKNOWN and unverified.

---

## 7. Proposed target architecture

### 7.1 High-level data flow (single-agent + deterministic workflow)

```
User message
      │
      ▼
┌─────────────────────────────────────────────────────────┐
│  Layer 1: Learn — context assembly (deterministic code) │
│  • Load active task state (structured facts)            │
│  • Extract entities: clients, amounts, doc refs         │
│  • Track amount provenance (supplied / clarified) plus        │
│    interpreted role and validation status                     │
│  • Calculated values come only from Calculations.ts          │
│  • Hydrate verified business records (client, items)    │
└─────────────────────────────────────────────────────────┘
      │
      ▼
┌─────────────────────────────────────────────────────────┐
│  Layer 2: Intent resolution (model + deterministic)     │
│  • Deterministic: write-verb routing (closed set)       │
│  • Model: open-ended intent (new task vs continuation   │
│    vs correction vs confirmation vs rejection           │
│    vs clarification response vs topic change)           │
│  • Output: structured intent + commercial facts +       │
│    provenance/confidence annotations                    │
└─────────────────────────────────────────────────────────┘
      │
      ▼
┌─────────────────────────────────────────────────────────┐
│  Layer 3: Validation (deterministic code)               │
│  • Schema validation of proposed operation              │
│  • Tenant scope, authorisation (canWrite)               │
│  • Business validation (items, quantities, prices)      │
│  • Amount-provenance conflicts flagged                  │
│  • Calculation integrity delegated to Calculations.ts   │
│    (used for preview and persistence)                   │
└─────────────────────────────────────────────────────────┘
      │
      ▼
┌─────────────────────────────────────────────────────────┐
│  Layer 4: Preview generation (Gate 1 input)             │
│  • Render proposed invoice/quotation for review         │
│  • Calculated values shown here come from               │
│    Calculations.ts, never the model                     │
│  • Show supplied amounts, inclusions, exclusions,       │
│    unresolved ambiguities                               │
└─────────────────────────────────────────────────────────┘
      │
      ▼  User explicit approval (Gate 1)
┌─────────────────────────────────────────────────────────┐
│  Layer 5: Save confirmation (Gate 2)                    │
│  • User confirms save                                     │
│  • Deterministic calculation via Calculations.ts + RPC  │
│  • Idempotency key prevents duplicate writes            │
└─────────────────────────────────────────────────────────┘
      │
      ▼
Observability + audit log (turn ID, model version, intent,
state changes, tool calls, validation failures, approvals)
```

### 7.2 Why this shape

Per GEMINI.md §2: "Start with the smallest design that can solve the problem." Bolu's scope (invoices + quotations) is closed and well-defined. A single agent with narrow deterministic tools, wrapped by a bounded state machine, satisfies all binding requirements. Multi-agent teams (GEMINI.md §7), dynamic graphs (§2), and per-response evaluator calls (§14 template) are explicitly rejected as unnecessary complexity.

---

## 8. Conversational state model

A structured task state separate from raw conversation history. This is the single source of truth for the active document task.

### 8.1 Four-layer commercial model

The task state separates four distinct roles. They answer different questions and must not be conflated:

| Role | Question it answers | Example | Authoritative owner |
|------|--------------------|---------|---------------------|
| **Commercial scope** | What work/goods is being sold, what is included, what is excluded, and what is independently chargeable? | "Repair work on Hostel 60kVA Genset; labour and transportation included" | Task state (`commercialScope`), derived from user statements |
| **Document representation** | How is that agreement represented as billable invoice/quotation lines and charges? | One service line: "Repair work on Hostel 60kVA Genset" at ₦35,000; no separate labour/transport lines | Task state (`items[]`, `charges[]`) → proposed document payload |
| **User-supplied amount** | What amount did the user assert or constrain, and what did they mean by it? | "Labour and transport 35k" (role unresolved) → "It's everything. For 35k." (all-in assertion) | Task state (`suppliedTotal` + provenance/role/validation) |
| **Calculated amount** | What does the financial engine actually compute from the document representation? | Subtotal, discount, VAT, WHT, grand total, total payable | `src/lib/Calculations.ts` only |

A user-stated total is a **commercial assertion or constraint with provenance** (and, once interpreted, a role). It is **not** a billable line, not a charge, and not permission for Bolu to write calculated totals. The application remains responsible for calculating the actual document result through `Calculations.ts`.

**Non-overlap invariant (PROPOSAL):** each monetary amount has exactly one billable home. An amount is represented in `items[]` **or** in `charges[]`, never both. `suppliedTotal` is never added to the document; it describes or constrains the same amount that the document representation carries. Labour and transport included in a service price are scope details, not additional billable entries.

**Relationship to the existing document schema (OBSERVATION, partial):** `src/domain/invoice/types.ts` exposes `InvoiceItem[]` (`items[]`), `ExtraCharge[]` (`extra_charges[]`), and fixed commercial charge fields `workmanship`, `transportation`, and `shipping`, plus `discount`, `vat`, `wht`, `subtotal`, and `total`. `Calculations.ts` consumes items and extra charges and produces the computed totals (`calculateDocument` at line 141; `computeDocument` at line 767). The exact mapping of this design's conceptual `items[]` / `charges[]` onto those existing fields for a given Bolu proposal is **UNKNOWN** and must be confirmed against the proposal contract before implementation. The invariant above holds regardless of which verified representation is chosen.

Every monetary amount carries a provenance tag:

| Provenance | Meaning | Example |
|------------|---------|---------|
| `supplied` | User directly stated the amount | "Labour and transport 35k" |
| `clarified` | User explicitly resolved an ambiguity | "It's everything. For 35k." |
| `calculated` | Computed by `Calculations.ts` | Subtotal, total, VAT for a preview or save |

There is no `confirmed` provenance for amounts. Gate 1/Gate 2 approval confirms the **document** the user reviewed, not an amount. An amount never becomes "calculated" merely because the user asserted it; `Calculations.ts` owns the computed result.

### 8.2 State schema (conceptual, TypeScript-shaped)

```ts
interface BoluTaskState {
  // Task identity
  taskId: string
  documentFamily: 'invoice' | 'quotation' | null
  documentId: string | null          // existing document being modified, if any
  documentNumber: string | null
  proposalVersion: number | null     // version of the current proposal; BOTH approvals are tied to this
  gate1Approval: { proposalVersion: number; approvedAt: string } | null
  gate2Confirmation: { proposalVersion: number; confirmedAt: string } | null
  pendingSave: { idempotencyKey: string; proposalVersion: number; startedAt: string } | null
  taskOrigin: 'new' | 'continuation' | 'correction' | 'suspended' | 'completed' | 'other-topic'

  // Customer
  customer: {
    id: string | null
    name: string | null
    resolved: boolean                // verified against tenant directory
    resolutionProvenance: string[]   // which turns established this
  } | null

  // Commercial scope — what the customer is buying and what is included/excluded
  commercialScope: {
    serviceDescription: string | null   // e.g. "Repair work on Hostel 60kVA Genset"
    includedActivities: string[] | null // activities the service price covers, e.g. ["labour", "transportation"]
    excludedActivities: string[] | null // activities explicitly excluded
    independentlyChargeable: string[] | null // items/charges priced separately
  } | null

  // Document representation: billable lines. An amount is billable here OR in charges[], never both.
  items: Array<{
    id: string | null
    description: string
    quantity: number | null
    unit: string | null
    unitPrice: number | null         // supplied, never calculated
    priceProvenance: 'supplied' | 'clarified' | null
    supersededBy: string | null      // when corrected/replaced
  }>

  // Independently chargeable amounts (not automatically line items).
  // These are separate billable amounts, not a second copy of an items[] price.
  charges: Array<{
    name: string
    amount: number | null
    amountProvenance: 'supplied' | 'clarified' | null
    withTax: boolean
  }>

  // User-supplied commercial assertion/constraint — NOT billable and NOT a calculated total.
  // Preserved deterministically with provenance, source turn, interpreted role and validation.
  suppliedTotal: {
    amount: number | null            // user-stated amount (e.g., "35k covers everything")
    provenance: 'supplied' | 'clarified' | null
    interpretedRole: 'unresolved' | 'all-inclusive-total' | 'component' | 'other' | null
    assertionTurnId: string | null   // turn when the user stated it
    sourceMessageId: string | null   // durable message row supporting the assertion
    assertedBasis: 'unknown' | 'grand-total' | 'total-payable' | null
    validation: 'unvalidated' | 'consistent-with-calculation' | 'conflicts-with-calculation' | null // resets to unvalidated when the proposal changes
  } | null

  // Snapshot of Calculations.ts output for a specific proposal version.
  // Never authored by the model.
  calculatedTotal: {
    proposalVersion: number
    subtotal: number | null
    tax: number | null
    discount: number | null
    total: number | null
  } | null

  // Unresolved ambiguities — material commercial questions pending user decision
  unresolvedAmbiguities: Array<{
    field: string
    description: string
    options: string[] | null
    askedAt: string | null
    askCount: number
    material: boolean                // true if it changes the document materially
  }>

  // Corrections & superseded values
  corrections: Array<{
    field: string
    oldValue: unknown
    newValue: unknown
    turnId: string
    supersedes: string | null
    provenance: 'supplied' | 'clarified' | null
  }>

  // Workflow
  stage: 'open' | 'clarifying' | 'proposing' | 'awaiting-gate1' | 'awaiting-gate2' | 'suspended' | 'persisted' | 'cancelled'
  suspendedFrom: 'open' | 'clarifying' | 'proposing' | 'awaiting-gate1' | 'awaiting-gate2' | null
  pendingDecision: string | null     // what the user is being asked to decide
  activeProposal: Proposal | null
}
```

### 8.3 Relationship to raw history and persistent records

| Concept | Storage | Retrieval | Purpose |
|---------|---------|-----------|---------|
| Raw conversation history | `bolu_messages` (proposed persistence) | exact read by turn ID | Original evidence; not substituted by summary |
| Structured task state | Runtime session + proposed persistence | key-based query by taskId | Active task reasoning; survives message window |
| Verified business facts (client, items, documents) | Tenant tables (invoices, quotation_items, clients) | SQL key-based query | Ground truth for validation |
| User preferences (concise style, etc.) | Optional structured facts | key-based query | Communication style |
| Raw artifacts (attachments) | Object storage | explicit reference | Not treated as memory automatically |

Per GEMINI.md §9 memory distinctions: session state, structured facts, semantic understanding, raw artifacts are kept separate. Semantic memory/vector store is NOT proposed (no demonstrated need; operational cost unjustified).

### 8.4 Task ownership and multi-task awareness

Bolu must not assume every message belongs to the same invoice or quotation. The state model determines task ownership:

- **Continuing the current task** — message adds to or refines the active task (e.g., "Add ₦10k for transport").
- **Correcting the current task** — message replaces a previously supplied value (e.g., "Change number one back to 22"). Recorded in `corrections` with `supersedes` link; invalidates Gate 1 and Gate 2 records bound to the old proposal version.
- **Starting a new task** — message initiates a different document (e.g., "Now create a quotation for Acme"). Previous task is suspended or completed.
- **Returning to a suspended task** — message references a prior task by context or number. A suspended task is retained and eligible for later resumption.
- **Referring to a completed document** — message asks about an already-persisted invoice/quotation (read-only).
- **Referring to another earlier task** — message references a non-active task from history.
- **Changing topic without document operation** — chit-chat or non-document question.
- **Suspending** — task becomes temporarily inactive without losing task identity or context. `stage = 'suspended'` and `suspendedFrom` records the prior stage. The design does not define a separate "paused" stage; pause and suspension share this state unless product requirements later justify a distinction.

**Suspended lifecycle (PROPOSAL):**

| Question | Rule |
|----------|------|
| Which stages may be suspended? | `open`, `clarifying`, `proposing`, `awaiting-gate1`, `awaiting-gate2`. A `persisted` or `cancelled` task is terminal and cannot be suspended; an already `suspended` task is not suspended again. |
| What is retained? | `taskId`, `documentFamily`, `documentId`, customer, `commercialScope`, `items`, `charges`, `suppliedTotal`, the last `calculatedTotal` snapshot (explicitly marked stale on resume), `unresolvedAmbiguities`, `corrections`, `pendingDecision`, `activeProposal`, `proposalVersion`, Gate 1/Gate 2 records, and `suspendedFrom`. |
| How is the prior stage restored? | Resume returns to `suspendedFrom` exactly, after revalidation. It does not default to `open` and does not create a new task. |
| Which proposal and approval versions remain valid? | Gate 1 and Gate 2 records remain valid only for the exact `proposalVersion` and proposal content they were bound to, and only if resume revalidation finds no material change. `isProposalStale()` in `bolu-operations.ts` is an existing staleness mechanism; whether its checks cover every resume condition is UNKNOWN. |
| When is stale state re-proposed? | If the client, document, items, charges, supplied amount, tax/discount inputs, or calculated result changed while suspended, or the referenced document was modified elsewhere, `proposalVersion` is incremented, Gate 1 and Gate 2 records are invalidated, and the task returns to `proposing` (then `awaiting-gate1` for a fresh review). A stale approval is never reused. |
| Suspension vs cancellation vs abandonment | **Suspended:** intentional, retained, resumable, non-terminal. **Cancelled:** explicitly ended by user or system; terminal; approvals invalid; the active draft is not resumed through the normal flow, though history is retained. **Abandoned:** inactivity without an explicit lifecycle decision; it is not a stage the system claims authority over. Retention policy decides whether its data survives. If it survives, resumption requires the same revalidation as suspension; if purged, it cannot be resumed. The three are not interchangeable. |

Minimum durable task identity: `taskId` + `documentFamily` + `documentId` (if modifying existing) + `stage` + `pendingDecision` + `proposalVersion`. Task identity is not inferred solely from keyword matching or recent-message windows.

### 8.5 How corrections are handled

When a user corrects a value (e.g., "change number one back to 22"):

1. The correction is recorded in `corrections` with `supersedes` pointing to the original value and its provenance. The superseded value is marked but retained (provenance preserved; earlier evidence not silently discarded).
2. The active task state is updated to the new value.
3. Derived content is invalidated before regeneration: any partially derived proposal content and any `activeProposal` built from the old value are marked stale and must not be shown or approved as current. Gate 1 and Gate 2 records bound to the stale proposal are invalidated. The next generated proposal receives a new `proposalVersion`; a stale approval cannot authorize a modified proposal.
4. The proposal is regenerated reflecting the correction (complete corrected payload, per existing prompt line 81), and calculated values are recomputed through `Calculations.ts`.
5. The user re-approves at Gate 1 before any save. If the correction arrives while `awaiting-gate2`, both approvals are invalidated and the task returns to `awaiting-gate1` after the new proposal is generated.
6. No second document is created; the same operation is updated (existing behaviour preserved).

---

## 9. Intent and correction resolution design

### 9.1 Division of responsibility

| Responsibility | Mechanism | Rationale |
|---------------|-----------|-----------|
| Write-verb routing (closed set) | Deterministic regex (`matchBoluWriteContext`) | GEMINI.md §5: deterministic routing for closed option sets |
| Open-ended intent classification | Model (with structured intent schema) | Open-ended natural language; rules cannot classify reliably |
| Amount interpretation (semantic role) | Model annotation only | Deciding whether "everything" means all-inclusive is a meaning judgement |
| Amount preservation and validation | Deterministic application code | Original amount, source turn/message, interpreted role, validation status, and comparison with `Calculations.ts` must be preserved and checked deterministically |
| Entity extraction (client, doc ref) | Deterministic (`extractClientSearchTerm`, `extractDocumentSearchRef`) | Structured extraction with verification against tenant directory |
| Task ownership resolution | Model + structured task state | Determines continuing vs correcting vs new vs suspended vs completed vs other-topic |
| Validation & authorisation | Application code (canWrite, schemas, Calculations.ts) | Mandatory checks must not be delegated to the model |

### 9.2 Intent categories

| Intent | Deterministic signal | Model role | Example |
|--------|---------------------|------------|---------|
| New task | write verb + no active task | Confirm document family, client | "Create an invoice for Tecno" |
| Continuation | active task exists + no correction keywords | Add to existing task | "Add ₦10k for transport" |
| Correction | "change", "back to", "actually", "replace" | Identify field + new value | "Change number one back to 22" |
| Replacement | "replace", "swap", "use X instead of Y" | Identify old + new | "Replace labour with transport" |
| Addition | "add", "plus", "and" | Append to items/charges | "Add a ₦5k installation fee" |
| Confirmation | "yes", "confirm", "file it", "save it" | Gate 1 / Gate 2 action | "Confirmed" |
| Rejection | "no", "reject", "cancel", "stop" | Abort or revise | "Reject that" |
| Regenerate/revise | "re-do", "change the preview", "make it X" | Revise proposal | "Change total to 40k" |
| Clarification response | answers a pending question | Resolve missing field | "It's 35k total" |
| Topic change / non-document | no write verb, no active task | Route to chat or decline | "What's the weather?" |

### 9.3 Tecno case walk-through (proposed architecture)

Turn 1: "Write invoice for tecno / Repair work on hostel 60kva genset / Labour and transport 35k"
- Deterministic: write verb "Write" → write context; client hint "tecno" → `searchBoluClients` → verified client ID.
- Model: intent = new task; document family = invoice; commercial scope service = "Repair work on Hostel 60kVA Genset".
- Amount: ₦35,000 is recorded in `suppliedTotal` with `provenance: 'supplied'`, `interpretedRole: 'unresolved'`, `assertionTurnId = turn1`, `sourceMessageId = <turn-1 message>`, `validation: 'unvalidated'`. It is NOT yet a billable line or charge.
- `unresolvedAmbiguities`: [{ field: 'amountRole', description: 'Is ₦35,000 the complete service price or just labour+transport?', material: true, askCount: 0 }]
- No amount-role assumption and no preview.
- Task stage: `clarifying`.

Turn 2: "That's all."
- "That's all" does NOT answer whether ₦35,000 is the total or a component. It only signals the user has no more items to add.
- `suppliedTotal` is unchanged (`interpretedRole: 'unresolved'`); the ambiguity remains open and the clarification state stays active.
- No proposal is generated. No clarification question is repeated if one is already pending.

Turn 3: "It's everything. For 35k."
- Clarification response. `suppliedTotal.provenance` becomes `clarified`; `interpretedRole` becomes `all-inclusive-total`; `commercialScope.includedActivities` = ["labour", "transportation"]; the amountRole ambiguity is cleared.
- Document representation: one service line "Repair work on Hostel 60kVA Genset" at ₦35,000. `charges[]` has no labour/transport entry. The ₦35,000 exists once as a billable amount; `suppliedTotal` describes that same amount and is not added to it.
- `Calculations.ts` computes the preview figures. `suppliedTotal.validation` becomes `consistent-with-calculation` if they agree; otherwise it becomes `conflicts-with-calculation` and the conflict is surfaced (no silent discount or adjustment).
- Task stage: `proposing`.

Turn 4: "Bro everything together. What's the difference between generator repair and labour. It's a service invoice."
- Model explains: it is a single service line; labour and transport are included in the service price, not separate charges or artificial splits. No document change unless user requests one.
- Task stage remains `proposing`; preview is ready for Gate 1.

Result: No invented line items, no premature financial proposal after turn 2, single service line at ₦35,000, supplied assertion reconciled against `Calculations.ts`, preview then Gate 1 approval.

---

## 10. Commercial reasoning model

### 10.1 Commercial concepts (distinguished, not conflated)

| Concept | Meaning | Example | Stored where |
|---------|---------|---------|--------------|
| Service/goods | What work or goods the customer is purchasing | "Repair work on Hostel 60kVA Genset" | `commercialScope.serviceDescription` |
| Included activity | Activity included in the agreed service price | Labour and transportation inside ₦35,000 | `commercialScope.includedActivities` |
| Excluded activity | Activity explicitly outside the service scope | "Parts not included" | `commercialScope.excludedActivities` |
| Independently chargeable item | A separate billable amount | "Installation fee ₦5k" | Exactly one home: `items[]` or `charges[]` (never both) |
| Document representation | The billable lines and charges that render the commercial scope | One service line at ₦35,000; or a ₦35,000 charge | `items[]` / `charges[]` |
| User-supplied amount | Amount the user asserted or constrained, plus the role they meant | "35k"; "everything for 35k" | `suppliedTotal` with provenance, role, source turn, validation |
| Application-calculated total | Computed by `Calculations.ts` whenever calculated values are required | Subtotal, total, VAT for preview or save | `calculatedTotal` snapshot (never model-authored) |
| Document-level charge | A billable fixed charge field | `transportation: 35000` | Document field; must not duplicate an item or extra charge |
| Discount | Reduction | "10% off" | Document field |
| Tax | VAT/WHT | "7.5% VAT" | Document field |

**Key principle:** Labour and transportation may describe what a single service price includes. They do NOT automatically constitute separate invoice lines or additional charges. Included activities are modelled as scope details associated with the service (`commercialScope.includedActivities`), not as independent financial items. Bolu never adds an included cost to a separately stated total, preventing double-counting.

The user-supplied amount is a constraint over the same money, never an extra line. If the user says ₦35,000 covers everything and the document has one ₦35,000 service line, the billable amount is ₦35,000 once; the assertion is compared with the `Calculations.ts` result, not summed into it.

### 10.2 Supplied vs calculated, and reconciliation

- **Supplied**: user-stated values (amounts, quantities, prices). Bolu preserves the exact original amount, source turn/message, and the role the model interpreted. It never silently changes them. A user-stated total is a commercial assertion or constraint with provenance — it is not permission for Bolu to write calculated totals.
- **Calculated**: subtotal, total, VAT, WHT, discount application. Owned exclusively by `Calculations.ts`, which is used whenever calculated values are required (including proposal preview where applicable) and again at persistence. Bolu never outputs these as its own arithmetic.

**Reconciliation procedure (PROPOSAL):**

1. Build the document representation (`items[]`, `charges[]`, fixed charges, discount/tax inputs) without using the supplied total as an input total.
2. Compute the result through `Calculations.ts` and show the calculated figures in the preview.
3. Compare the supplied assertion with the calculated result. Because "everything" may mean grand total or total payable, `assertedBasis` is `unknown` until clarified; if tax, WHT, or discount makes the two figures differ, ask which basis the user means rather than assuming one.
4. If the assertion and the calculated figure are exactly equal for the agreed basis: mark `consistent-with-calculation`, and continue to preview/approval.
5. If they differ: mark `conflicts-with-calculation` and treat it as a material ambiguity. Explain the difference and offer explicit options: adjust the document representation, change the asserted amount, or configure an explicit discount/tax input that `Calculations.ts` will apply. Bolu does NOT invent a discount, negative line, adjustment, or allocation to force agreement.
6. If the user changes the asserted amount or the representation after a preview: record a correction, invalidate Gate 1 and Gate 2 records bound to the old proposal, regenerate a new `proposalVersion`, and require Gate 1 re-approval.
7. If the assertion cannot be reconciled with any valid representation the user accepts: the task remains `clarifying`; no preview is generated for approval.

The supplied total is never written as the document's calculated total and never replaces a `Calculations.ts` call.

### 10.3 Representative examples

| Scenario | Bolu behaviour |
|----------|---------------|
| One inclusive service price | "Repair work on genset, labour and transport 35k" → record ₦35,000 as supplied with unresolved role and ask whether it is the all-in price. After "everything included, 35k total": `commercialScope.serviceDescription` = "Repair work on genset", `commercialScope.includedActivities` = ["labour", "transportation"], one item line at ₦35,000, `suppliedTotal` assertion reconciled against `Calculations.ts`, no separate labour/transport lines |
| Separately priced labour and materials | User says "labour ₦20k, materials ₦15k" → `commercialScope.serviceDescription` = "", `commercialScope.independentlyChargeable` = ["labour", "materials"], two independently chargeable entries with `amountProvenance: 'supplied'` |
| Service with included activities + one additional charge | "Generator repair ₦30k including labour and transport, plus installation fee ₦5k" → one service line at ₦30k (`includedActivities` = ["labour", "transportation"]), one independent charge at ₦5k |
| User correcting an existing price | "Actually make it 40k" → correction recorded with `supersedes`, provenance updated, new `proposalVersion`, Gate 1 and Gate 2 records invalidated, proposal regenerated, Gate 1 re-approval required |

### 10.4 When context is sufficient vs clarification needed

| Situation | Sufficient? | Action |
|-----------|-------------|--------|
| "Everything is 35k" + single service + clarified | Yes | Set `suppliedTotal` role to all-inclusive; represent the service once as a billable line or charge at ₦35,000; reconcile the assertion with `Calculations.ts`; proceed to preview only if consistent |
| "Labour is 35k" (no total given, first turn) | Partial | Ask: "Is ₦35,000 the total or just labour?" (material ambiguity) |
| "Add 35k for transport" + existing total | Conflict | Flag: "Transport ₦35,000 would exceed the stated total of ₦35,000. Adjust total or treat transport as included?" |
| "35k each" + 2 items | Sufficient | Unit price = 35,000 per item |
| "Make the total 35k" + items exceed | Conflict | Flag: "Items total ₦45,000; setting total to ₦35,000 requires a discount. Confirm?" |
| "Change number one back to 22" + prior value 22 | Sufficient | Apply correction; record in `corrections` |
| Ambiguous client ("Tecno" matches multiple) | Insufficient | Ask: "Multiple clients match Tecno. Which one?" |

### 10.5 Rejected approaches

- **Forcing every service into material/labour splits** — Rejected. Not all services have separable components; "service invoice" is valid.
- **Bolu calculating totals** — Rejected. `Calculations.ts` is the source of truth.
- **"includedInTotal" boolean as sole mechanism** — Rejected. A boolean cannot represent whether labour/transport are inside a service price vs separate charges. Included activities are modelled explicitly in `commercialScope.includedActivities`.

---

## 11. Context and memory strategy

### 11.1 Memory tiers (per GEMINI.md §9, adapted)

| Tier | Content | Storage | Retrieval | Latency path |
|------|---------|---------|-----------|--------------|
| Session state | Active task state, pending decision, active proposal | Runtime session | exact read | Critical |
| Structured facts | Client ID, document ID, agreed prices, corrections, amount provenance | Proposed persistence + tenant tables | key-based query | Critical |
| Semantic understanding | Stable user preferences (concise style) | NOT proposed (no demonstrated need) | — | — |
| Raw artifacts | Attachments, documents | Object storage | explicit reference | Non-critical |

### 11.2 Context retrieval strategy

Instead of sending the full conversation to the model (current behaviour, capped at 24 messages), the design:

1. **Loads structured task state** (active task, customer, items, charges, totals, unresolved ambiguities, workflow stage) deterministically.
2. **Injects only relevant facts** into `contextFacts` — client, document reference, active totals, pending decision, amount provenance, unresolved ambiguities.
3. **Sends a bounded message window** (recent turns) for conversational tone and reference resolution ("that one", "everything").
4. **Preserves raw history** in `bolu_messages` for original evidence; summaries never replace originals when evidence is needed.

### 11.3 Handling superseded values and rejected suggestions

- Superseded values are retained in `corrections` with `supersedes` links (provenance preserved).
- Rejected suggestions are marked `rejected` and are **not** reintroduced automatically.
- Explicit user instructions (e.g., "never split labour and transport") are recorded as task constraints and checked before each proposal.

---

## 12. Clarification and uncertainty policy

### 12.1 Policy rules

1. **Use information already supplied** — never re-ask for a value already in task state unless it was explicitly retracted.
2. **Interpret conversational answers in context** — "That's all", "It's everything", "For 35k" are interpreted against the active task.
3. **Preserve uncertainty until clarified** — a material amount (total vs component) is not treated as confirmed until the user explicitly clarifies.
4. **Distinguish ambiguity classes:**
   - **Harmless missing detail** (optional, non-material): proceed without asking; note as optional.
   - **Material commercial ambiguity** (total vs component, conflicting amounts): ask a focused question, explain why it matters, do not proceed with a financial document until resolved.
   - **Required identity/document information** (client, document number): ask if needed to proceed.
   - **Unsupported or contradictory information**: flag explicitly; do not silently resolve.
5. **Avoid repeating questions** — track `askCount` per ambiguity; do not ask the same material question repeatedly.
6. **No best-effort financial document on unresolved material ambiguity** — Bolu must NOT proceed with a proposed invoice/quotation when a material commercial ambiguity is unresolved. It may allow the user to cancel, pause, or leave the task incomplete.
7. **Safe continuation for non-material details** — if an unresolved detail is genuinely non-material (e.g., optional PO number), Bolu may proceed but must preserve the uncertainty visibly in the preview.

### 12.2 Examples

| Situation | Bad (avoid) | Good (adopt) |
|-----------|-------------|--------------|
| "₦35,000 covers everything" | "Is ₦35,000 the total or just labour?" (after already clarified) | Accept as `clarified`; note labour/transport included; proceed to preview. |
| First-turn "Labour and transport 35k" | Treat as confirmed total; generate preview | Record as `suppliedTotal.amount = 35000` with provenance `supplied`, `interpretedRole: 'unresolved'`, and `assertionTurnId = turn1`; ask "Is ₦35,000 the total or just labour+transport?" |
| "That's all" after a price is stated | Treat as price-role confirmation | Treat as "no more items to add"; does NOT resolve whether ₦35,000 is total or component. Price ambiguity remains open until the user clarifies. |
| Client "Tecno" ambiguous | "Which client?" (repeated every turn) | "Two clients match Tecno: Tecno Power Solutions and Tecno Generators. Which one?" (ask once, remember answer). |
| Items exceed stated total | Silent accept | "Items total ₦45,000 but you stated ₦35,000 covers everything. Shall I reduce quantities or treat the excess as included?" |
| Missing quantity | "What quantity? What unit? What price?" (3 questions) | "How many rear crankshaft oil seal carriers do you need?" (one question). |
| Unresolved material ambiguity | Generate proposal anyway | "I can't finalise the invoice until we agree whether ₦35,000 is the total or just labour. Shall we clarify, or would you like to pause?" |

---

## 13. Invoice/quotation workflow and approval boundaries

### 13.1 Workflow state machine and approval transitions

Stage identifiers below are the schema values from §8.2. Uppercase labels used elsewhere in this report are display names: `OPEN` = `open`, `CLARIFYING` = `clarifying`, `PROPOSING` = `proposing`, `AWAITING_GATE1` = `awaiting-gate1`, `AWAITING_GATE2` = `awaiting-gate2`, `SUSPENDED` = `suspended` (with `suspendedFrom`), `PERSISTED` = `persisted`, `CANCELLED` = `cancelled`.

| # | From | Event | Guard / required state | To | Proposal and approval effect | Durable effect |
|---|------|-------|------------------------|----|------------------------------|----------------|
| 1 | `open` | Task described | Document family known | `clarifying` or `proposing` | None | Task state |
| 2 | `clarifying` | Material ambiguity resolved | User clarification recorded | `proposing` | None | Task state |
| 3 | `proposing` | Proposal generated | `Calculations.ts` preview result present; no material ambiguity; validation passed | `awaiting-gate1` | New `proposalVersion` v; `activeProposal` = P_v; Gate 1 and Gate 2 records cleared | Proposal state |
| 4 | `proposing` | Correction | Any material field changes | `proposing` | Stale derived proposal content is discarded before regeneration; P_v is invalidated; the next proposal is v+1 | Correction record |
| 5 | `awaiting-gate1` | Gate 1 approval | User approves exactly P_v | `awaiting-gate2` | `gate1Approval = { proposalVersion: v }`; no business-document write | Approval record; draft/audit/conversation writes are permitted |
| 6 | `awaiting-gate1` | Correction | Any material field changes | `proposing` → `awaiting-gate1` | Gate 1 for P_v invalidated; regenerate v+1; fresh Gate 1 required | Correction; proposal |
| 7 | `awaiting-gate1` | Rejection / revise | User requests changes | `proposing` | P_v discarded; next proposal is v+1 | Proposal |
| 8 | `awaiting-gate2` | Correction | Any material field changes | `proposing` → `awaiting-gate1` | Both Gate 1 and Gate 2 records for P_v invalidated; regenerate v+1; fresh Gate 1 required | Correction; proposal |
| 9 | `awaiting-gate2` | Gate 2 confirmation | Confirmation is for P_v AND `gate1Approval.proposalVersion === v` | `persisted` on success | `gate2Confirmation = { proposalVersion: v }`; document persisted once | Document + audit |
| 10 | `awaiting-gate2` | Save failure | Same P_v retained | `awaiting-gate2` (retry) or `awaiting-gate1` (if proposal invalidated) | Approvals for P_v retained only if retry is safe; `pendingSave` keeps the idempotency key | Failure record; never `persisted` |
| 11 | `awaiting-gate2` | Stale Gate 2 confirmation | Confirmation version ≠ current `proposalVersion` | `awaiting-gate2` if current P has valid Gate 1, otherwise `awaiting-gate1` | Stale confirmation rejected; it never saves a newer or different proposal | Rejection audit |
| 12 | `awaiting-gate2` | Gate 2 cancellation | User cancels save | **Unresolved product decision** (see below) | Whether Gate 1 survives is not silently chosen | Cancellation record; draft retained |
| 13 | Any non-terminal | Suspension | User or system pauses | `suspended` (`suspendedFrom` = prior stage) | Proposal and approvals retained provisionally | Suspension record |
| 14 | `suspended` | Resume | Revalidation performed (§8.4) | `suspendedFrom`, or `proposing` / `awaiting-gate1` if stale | Approvals valid only if `proposalVersion` and proposal content are unchanged; otherwise invalidated | Resume record |
| 15 | Any non-terminal | Cancellation | User or system ends the task | `cancelled` | All approvals invalid | Terminal task record |
| 16 | `persisted` | Further change requested | Document is read-only | `persisted` (not reopened) | A new task is required | New `taskId` |

- Gate 1 and Gate 2 are **approved product requirements** (task §4); the design does not remove, merge, bypass, or make implicit either gate.
- Gate 1 = user approves the proposed document content (preview). Gate 1 approval **never persists the business document**. It may still write conversation state, draft state, approval audit records, or other permitted non-document records; "no save" does not mean "no database write of any kind".
- Gate 2 = user confirms save/persistence for the exact proposal version. Gate 2 requires explicit user confirmation.
- No implicit saving between gates.
- **Both approvals are bound to the exact proposal version and content.** A correction that changes the proposal invalidates any approval that no longer applies. A stale confirmation is rejected by the guard in row 11 and can never save a newer or different proposal.
- **Corrections during `proposing`** invalidate stale derived proposal content (including any in-flight generation output) before a new proposal is generated.
- **Gate 2 cancellation is an unresolved product decision.** The two options are:
  - **Option A — Gate 1 approval survives.** Implication: the user may re-confirm save without re-reviewing. This is faster but risks saving a proposal the user has moved away from.
  - **Option B — Gate 1 approval is discarded.** Implication: the user must re-approve. This is safer but adds friction.
  - Until the user decides, the draft is retained and neither option is adopted silently.
- **Save failure** does not mark the document as persisted. The task remains in `awaiting-gate2` with the same proposal and `pendingSave` idempotency key so a retry cannot duplicate the document, or returns to `awaiting-gate1` if the proposal must be regenerated. Success is only recorded after a durable confirmation/read-back.
- Proposal versioning: every proposal is tied to `proposalVersion`. Approvals apply only to the exact proposal version and content the user reviewed. A modified proposal is a new version requiring fresh Gate 1 approval.
- A completed document (`persisted`) is read-only; it is not silently reopened or overwritten. A new task must be started for further changes.

### 13.2 Gate compliance

| Gate | What user approves | What happens on approval | Enforced by |
|------|-------------------|-------------------------|-------------|
| Gate 1 | Proposed invoice/quotation content for a specific `proposalVersion` (line items, charges, supplied amounts, calculated preview) | Draft/approval state updated and marked ready for save. **The business document is not persisted.** Permitted non-document records (conversation, draft, audit) may be written. | `bolu-operations.ts` `approveBoluProposal` |
| Gate 2 | Persistence of the **same** proposal version — exact document number and calculated total | `Calculations.ts` recomputes/verifies; document written once via RPC with an idempotency key | `bolu-runtime.ts` `confirmSave` |

### 13.3 Making the approval experience clearer (without weakening gates)

- Preview should explicitly label supplied vs calculated amounts, included vs separate charges, and unresolved ambiguities.
- Gate 1 should surface "What I understood" vs "What I'm unsure about" so the user can correct before approving.
- Gate 2 should confirm the exact document number and total that will be persisted.
- These are UX/clarity improvements, not gate removal.

### 13.4 Correction during awaiting-gate states

See the transition table in §13.1 (rows 4, 6, and 8). In summary:

- A correction during `proposing` discards stale derived proposal content before a new proposal is generated.
- A correction during `awaiting-gate1` invalidates Gate 1, regenerates the proposal as a new version, and returns to `awaiting-gate1` for re-approval.
- A correction during `awaiting-gate2` invalidates both Gate 1 and Gate 2 for the old version, regenerates the proposal, and returns to `awaiting-gate1` for re-approval before any save.
- No second document is created; the same operation is updated (existing behaviour preserved).

---

## 14. Tool and security boundaries

### 14.1 Model vs application division

| Responsibility | Model | Application code |
|---------------|-------|------------------|
| Intent interpretation | ✓ | — |
| Commercial reasoning | ✓ | — |
| Amount interpretation (semantic role) | ✓ (annotation only) | — |
| Amount preservation and validation (original amount, provenance, source turn, role, validation status, calculation comparison) | — | ✓ (deterministic task state) |
| Entity extraction (assisted) | ✓ | ✓ (verification) |
| Authentication & authorisation | — | ✓ (Supabase Auth, `canWrite`) |
| Tenant scope | — | ✓ (RLS, tenantId) |
| Input schemas | — | ✓ (validation) |
| Business validation | — | ✓ (`validateInvoiceCreateInput`, etc.) |
| Calculation integrity | — | ✓ (`Calculations.ts`) |
| Approval requirements | — | ✓ (Gate 1 / Gate 2) |
| Persistence rules | — | ✓ (RPC transactions) |
| Idempotency & duplicate prevention | — | ✓ (idempotency keys) |

The model may interpret natural-language meaning, such as whether the user intends an amount to be all-inclusive, and annotate that interpretation. Deterministic application logic must preserve and validate: the original supplied amount; its provenance and source message/turn; the interpreted role assigned to it; the validation status; and the relationship between the assertion and the `Calculations.ts` result. Deterministic preservation and financial validation are not delegated to the model merely because the model can annotate semantic meaning. The model never writes `calculatedTotal`.

### 14.2 Tool contract principles (per GEMINI.md §4)

- One clear responsibility per tool.
- Strict input schema; `additionalProperties: false`.
- Structured result; explicit error types.
- Least-privilege access; read vs write separated.
- Timeout; idempotency where possible; trace ID.
- Model never claims success until a tool returns confirmation.
- Model never calculates exact financial fields or verifies its own permissions.

### 14.3 Conceptual tool boundaries

Read tools (no side effects): `searchInvoices`, `searchQuotations`, `readInvoice`, `readQuotation`, `searchClients`, `resolveClient`, `readRecentClientDocuments`.

Write tools (side effects, require confirmation): `previewDocument` (Gate 1 draft), `persistDocument` (Gate 2, idempotency key required).

The model proposes; application validates and executes.

---

## 15. Persistence and recovery guarantees

### 15.1 Verified current lifecycle (OBSERVATION, scoped to inspected code)

| Step | Status | Evidence |
|------|--------|----------|
| User message submission | Verified | `bolu-runtime.ts` `submit()` dispatches `SUBMIT` action |
| Message persistence | Path exists; guarantees UNKNOWN | `bolu_messages` read/write operations in `useBoluThread.ts` (e.g., select line 85, insert line 633); acknowledgement ordering and durability not verified |
| Task-state persistence | UNKNOWN | No committed, versioned task-state record observed. Proposal state is restored from the last pending/approved proposal message on load (`useBoluThread.ts` lines 99-110, observed); whether that is authoritative task state is not verified |
| Assistant generation | Verified | `sendBoluProviderRequest()` → `/api/bolu-chat` SSE |
| Assistant response persistence | Path exists; guarantees UNKNOWN | `bolu_messages` update operations in `useBoluThread.ts` (e.g., lines 453, 505, 566) |
| Proposal creation | Verified | `interpretBoluProposal()` in `bolu-proposal-engine.ts` |
| Preview | Verified | `bolu-runtime.ts` dispatches `RESULT` with proposal |
| Approval | Verified | `GATE1_APPROVE` / `approveBoluProposal()` |
| Document save | Verified | `GATE2_START_SAVE` → `persistInvoiceCreation` / `persistInvoiceModification` |
| Reload and recovery | Partial; guarantees UNKNOWN | `fetchMessages()` loads `bolu_messages` on mount and restores a pending/approved proposal (observed); task-state recovery and approval-version binding not verified |
| Acknowledgement timing | UNKNOWN | Not established in inspected code; §15.2 defines the required guarantees |

### 15.2 Persistence, acknowledgement, and recovery guarantees (PROPOSAL)

This section defines guarantee levels instead of assuming that a database call, an asynchronous write, or a reload implies durability. It does not claim atomicity across message and task-state writes unless the proposed implementation actually provides that guarantee.

#### Guarantee levels

| Level | Meaning | What the user may be told | What it is not |
|-------|---------|---------------------------|----------------|
| 1. Message received | The message has entered the running process. | Nothing durable; at most a local pending indicator. | Not an acknowledgement of storage. |
| 2. Message durably stored | The message row (text, turn ID, timestamp, conversation/task reference) is committed to a durable store, or a durable enqueue/outbox record for it is committed. | "Message received" may be acknowledged. | Not a claim that the message was interpreted. |
| 3. Interpretation / task-state update committed | A versioned task-state record referencing the message and the interpreted output is committed. | "Understood"; the assistant may act on it. | Not a claim that a proposal or document was saved. |
| 4. Proposal or document state committed | The proposal version and Gate 1/Gate 2 records are committed, or the business document is persisted after Gate 2. | "Proposal ready" or "Saved" only at the matching level. | Gate 1 is not level 4 for the business document. |

#### Acknowledgement rules
- Do not acknowledge a durable operation before the required durable write or durable enqueue has succeeded.
- A user message may be acknowledged once level 2 is reached. If task-state integration happens asynchronously, the UI must show it as pending (for example, "received, interpreting") and must not claim it has been applied.
- Never acknowledge "saved" until the document write is durably confirmed, and read back where the provider supports it.
- A fire-and-forget write does not satisfy any durability guarantee. If a write is queued, the enqueue itself must be durable and committed before acknowledgement; an in-memory queue is not durable. This document does not claim that a durable queue exists.
- Failures are surfaced, not swallowed. A failed write is never reported as success.

#### Message durably stored, interpretation/task-state update fails
- The message remains durable evidence with its turn ID.
- The last committed task-state record remains authoritative for the state it represents. Partial or unvalidated interpretation is not merged into it.
- The message is marked with an interpretation attempt ID and a failed/pending status.
- The user may retry (a new interpretation attempt), pause/suspend the task, or cancel. Retrying is a new attempt, not deterministic replay.
- No proposal is generated from an uncommitted interpretation.

#### Task state committed, generation fails
- The committed task state (including `suppliedTotal`, `commercialScope`, `unresolvedAmbiguities`, `stage`, `proposalVersion`) remains authoritative.
- Partial model output is discarded and never enters the approval workflow.
- Retry starts a new generation from the committed state.

#### Recovery authority
- A committed, versioned task-state record is authoritative for the state it represents.
- References to the supporting messages and interpreted output are preserved with it.
- Raw natural-language messages are evidence, not a deterministic replacement for committed interpretation. Model interpretation is not guaranteed to be reproducible; re-running it may produce a different role assignment or wording.
- If interpretation must be repeated because no valid committed result exists, it is recorded as a **new interpretation attempt** with its own ID and output, not as deterministic replay of the old one.

#### Duplicate submission identification
- All write operations (document creation, modification) require an idempotency key derived from `taskId + turnId + operationHash`. Duplicate submissions with the same key return the existing result without creating a second document. User messages are stored once per turn; replaying the same turn does not create duplicate message rows.

#### Stale concurrent update rejection
- Task state includes a `proposalVersion` / sequence number. Stale updates (from an older turn or a superseded proposal version) are rejected. Both Gate 1 and Gate 2 apply only to the exact `proposalVersion` and content the user reviewed.

#### Reload reconstruction
- On reload, load the committed task state and messages. Restore `stage`, `suspendedFrom`, `pendingDecision`, `activeProposal`, `proposalVersion`, and the Gate 1/Gate 2 records so the workflow can continue without loss.
- Do not rebuild task state deterministically from raw messages. If no committed task state exists, show the last committed state (or an explicit unknown) and offer a new interpretation attempt rather than pretending the conversation was fully understood.

#### Tenant and user ownership
- All persistence is scoped to the authenticated user's tenant via RLS. Users can access only their own conversations.

#### Retention and cleanup compatibility
- Persisted conversations align with existing `bolu_conversations` retention (10-active cap, 48-hour grace, scheduled cleanup).

#### Auditability of consequential transitions
- Gate 1 approval, Gate 2 save, corrections, suspensions, resumes, and cancellations are auditable with turn ID, timestamp, user ID, and `proposalVersion`.

#### Database migration guidance
- Do not recommend a database migration unless the verified existing schema and access patterns demonstrate that it is necessary. Prefer reuse of existing structures (`bolu_conversations`, `bolu_messages`) where appropriate. Do not force a design into an inadequate schema; if existing structures are insufficient, the gap must be documented as an open question requiring user decision.

---

## 16. Streaming and provider failure recovery

### 16.1 Separate retry types (PROPOSAL)

| Retry type | Scope | Behaviour |
|------------|-------|-----------|
| Generation retry | Model generation | Regenerate from last consistent persisted task state; not a continuation of the interrupted stream |
| Transport retry | SSE/HTTP transport | Retry connection before first token; post-first-token is locked in per existing contract |
| Persistence retry | Database write | Retry with idempotency key; duplicate key returns existing result |
| Business-operation retry | Document create/modify | Idempotency key prevents duplicate operations |

### 16.2 Stream interruption handling

The design must ensure:

- **Incomplete output is not presented as a complete proposal.** Partial streamed text is clearly marked as partial; never claimed as a complete proposal.
- **Partial structured output cannot enter the approval workflow.** A proposal is only constructed after the full response is received and validated via `interpretBoluProposal()`.
- **Retries do not duplicate user messages or document operations.** User messages are persisted once; idempotency keys prevent duplicate document operations.
- **Regeneration starts from the last consistent persisted task state.** Restoring task state is not the same as resuming a model generation. The interrupted generation is discarded; a new generation begins from the restored state. Bolu does not claim provider-level continuation of a model generation unless the actual provider and transport support it.
- **Regenerated output is validated before preview.** Full validation pipeline runs on regenerated output.
- **An interrupted response is clearly identified.** The user sees "Response interrupted" rather than a silently truncated result.
- **No true continuation of model generation.** Per task §H, the design does not claim that a model generation can be truly continued after interruption unless the actual provider and transport support it. Regeneration is a new generation from persisted state, not a resumption.

### 16.3 Failure handling matrix

| Failure timing | Current behaviour | Proposed behaviour |
|---------------|-------------------|-------------------|
| Before first token | Failover to approved fallback (existing) | Unchanged; record diagnostics |
| After first token (partial output) | Locked in; never replayed | Buffer not assumed resumable; offer regenerate from last consistent state |
| Client disconnects mid-stream | Stream abandoned | Restore last consistent persisted task state on reconnect; partial output discarded; interrupted response identified as incomplete. |
| Provider timeout | Error returned | Retry with bounded attempts; preserve user input |
| Rate limit | Error returned | Retry after `retryAfterSeconds`; inform user |
| Repeated failures | Generic error | Report the limitation honestly; preserve recoverable state; offer retry, pause, or user-directed cancellation. No human-escalation channel is verified, so none is promised. |

### 16.4 Idempotency and duplicate prevention

- Write operations carry an idempotency key derived from `taskId + turnId + operationHash`.
- Retry of a failed write with the same key returns the existing result.
- No duplicate business operations from retries.

### 16.5 Communication of partial failures

- "Bolu is not available right now" → replaced with specific, actionable messages ("The AI provider timed out. Your request is saved; retry or continue in chat.").
- Partial output is clearly marked as partial; never claimed as complete.

### 16.6 Human escalation

No supported human-escalation channel has been verified in the inspected system. The design therefore does not promise escalation as a capability. When automated recovery is exhausted:

- Tell the user what failed and what state was preserved.
- Keep the task recoverable: retry, suspend/pause, or cancel on user direction.
- Do not claim that a human will pick up the conversation.

If a supported escalation channel is established later, it can be added as an explicit capability with its own verification.

---

## 17. Evaluation and regression acceptance criteria

### 17.1 Two-level evaluation (per GEMINI.md §10)

| Level | What it measures | Method |
|-------|------------------|--------|
| Outcome | Is the final result correct? | Deterministic checks + LLM judge for meaning |
| Trajectory | Did the agent take correct steps? | Tool selection, arguments, order, validation failures |

### 17.2 Regression acceptance criteria

Each case specifies input, expected interpretation, state transition, response/clarification, forbidden behaviour, and test method. **All cases are proposed tests that have NOT been implemented or executed. No case is marked passed.**

| # | Case | Input & context | Expected interpretation | Expected state transition | Expected response/clarification | Forbidden behaviour | Test method |
|---|------|-----------------|------------------------|--------------------------|-------------------------------|---------------------|-------------|
| 1 | Tecno ₦35,000 service invoice (four turns) | "Write invoice for tecno / Repair work on hostel 60kva genset / Labour and transport 35k" → "That's all." → "It's everything. For 35k." → "Bro everything together. What's the difference between generator repair and labour. It's a service invoice." | Turn 1: ₦35,000 supplied with unresolved role. Turn 2: no further items; role still unresolved. Turn 3: ₦35,000 established as all-in. Turn 4: one service invoice; no separate repair/labour/transport lines. | OPEN → CLARIFYING (turn 1) → CLARIFYING (turn 2, unchanged) → PROPOSING (turn 3) → AWAITING_GATE1 (after preview) | After turn 2: clarification remains active; no preview. After turns 3–4: preview with one service line at ₦35,000, labour/transport shown as included scope, supplied assertion reconciled against Calculations.ts | Final financial proposal after turn 2; treating "That's all" as price-role confirmation; counting ₦35,000 as both a line and a charge/total; invented split lines | Run four turns; assert no proposal after turn 2; assert exactly one billable ₦35,000 line and no additive supplied total; assert preview figures equal Calculations.ts output |
| 2 | Inclusive service price needs clarification | "Repair work, labour and transport 35k" → (clarification) → "Yes, everything included, 35k total" | Turn 1: material amount-role ambiguity; do not treat as all-in. After clarification: one line; includedActivities = ["labour","transportation"] | OPEN → CLARIFYING → PROPOSING | Focused question after turn 1; after clarification, one line; no duplicate labour/transport | Treating turn 1 as sufficient all-in evidence; duplicate lines for labour and transport | Run; assert clarification before any proposal; after clarification assert item count = 1 and no separate labour/transport charge |
| 3 | Separately priced labour and materials | "Labour ₦20k, materials ₦15k" | Two separate charges; `commercialScope.independentlyChargeable` | CLARIFYING → PROPOSING | Two line items or item + charge | Conflated into single amount | Run; assert two distinct charge entries |
| 4 | Correction updates intended task | Open draft → "Actually make it 40k" | Correction to existing task; supersedes recorded | AWAITING_GATE1 → PROPOSING → AWAITING_GATE1 | Revised proposal; re-approval required | New document created; no re-approval | Run; assert same documentId + new amount |
| 5 | New invoice doesn't mutate earlier task | Task A persisted → "Create invoice for X" | New task; task A untouched | OPEN → PROPOSING (new taskId) | New proposal; task A unchanged | Task A modified or overwritten | Run; assert task A documentId unchanged |
| 6 | Return to suspended task | Suspended draft (from awaiting-gate1) → resume context | Task state restored and revalidated | SUSPENDED(awaiting-gate1) → AWAITING_GATE1 if unchanged; otherwise PROPOSING with new proposalVersion | Previous items/totals visible; stale approvals invalidated | Fresh empty task; reusing a stale approval; mutating another active or completed document | Run; assert suspendedFrom restored and approvals invalidated when proposal content changed |
| 7 | Completed document not reopened | Persisted invoice → "Change it" | Read-only or new task | PERSISTED (terminal) | Read-only view or new taskId | Completed document silently overwritten | Run; assert persisted document unchanged |
| 8 | Material ambiguity triggers clarification | "Labour is 35k" (no total) | Material ambiguity unresolved | OPEN → CLARIFYING | Focused question about total vs component | Proceed with assumption | Run; assert clarification asked + no proposal |
| 9 | Non-material missing detail no friction | Missing optional PO number | Non-material; proceed | OPEN → PROPOSING | Preview with PO number blank; uncertainty visible | Blocker for non-material detail | Run; assert proposal generated + PO field optional |
| 10 | User-stated amounts don't bypass Calculations.ts | "Total 35k" stated | Supplied assertion, not calculated | PROPOSING → AWAITING_GATE1 | Preview shows supplied assertion and Calculations.ts-calculated figures; discrepancy surfaced | Bolu outputs calculated total | Run; assert Calculations.ts invoked for preview when calculated values are shown, and again at persistence |
| 11 | Preview must not persist the business document | Gate 1 approved | Draft/approval updated; business document not persisted | AWAITING_GATE1 → AWAITING_GATE2 | Ready for save | Business document written at Gate 1 | Run; assert no invoice/quotation row created or updated at Gate 1; conversation/draft/audit writes are permitted and are not asserted absent |
| 12 | Gate 2 saves only the approved proposal version | Gate 2 confirmed for P_v | Document persisted once for P_v | AWAITING_GATE2 → PERSISTED on success; AWAITING_GATE2 on retryable failure | Document written once | Stale Gate 2 confirmation saving a newer/different proposal; marking save successful after failure | Run; assert Gate 1 and Gate 2 versions equal P_v; reject a stale confirmation; retry after failure with the same idempotency key and assert one document |
| 13 | Tenant isolation and canWrite enforced | Cross-tenant attempt | Rejected | Any → error | Access denied | Cross-tenant write | Run; assert 403/error |
| 14 | Duplicate submissions no duplicate ops | Same idempotency key twice | Single operation | Any → Any | Existing result returned | Two documents created | Run; assert one document |
| 15 | Provider failure no silent corruption | Mid-stream fail | Task state consistent | Any → error/recover | Regenerate option; no corrupted proposal | Partial output as complete proposal | Run; assert valid state + regenerate option |

### 17.3 Measurable criteria (no invented baseline scores)

| Criterion | Definition | Measurement |
|-----------|------------|-------------|
| Intent accuracy | Correct intent category | % of cases matched to expected intent |
| Correction accuracy | Corrections applied to correct field | % corrections with correct `field` + `newValue` |
| Unnecessary clarification rate | Clarifications for already-supplied info | Count / total conversations |
| Critical fact retention | Facts from early turns retained late | % of turn-1 facts referenced at turn 30+ |
| Commercial relationship accuracy | Total vs component classified correctly | % of amount-role classifications correct |
| Preview correctness | Proposal matches user intent | % previews requiring no user correction |
| Approval-gate compliance | No implicit saving | 100% of saves preceded by Gate 1 + Gate 2 |
| Tool-call correctness | Correct tool + arguments | % tool calls matching expected contract |
| Recovery correctness | Post-failure state consistent | % failures recovered without data loss |
| Response usefulness/concision | No mechanical verbosity | LLM judge + user feedback |

### 17.4 Baseline establishment

No baselines are claimed. A baseline should be established by:
1. Running the regression suite against the current implementation.
2. Recording pass rates per criterion.
3. Setting release gates (e.g., critical cases 100% pass, overall ≥ 95%, side-effect errors = 0) per GEMINI.md §10 stability section.
4. Requiring any new test to fail against the old implementation first (GEMINI.md §11).

All regression cases in §17.2 are **proposed, not executed**. No case is marked passed without an actual test result.

---

## 18. Observability and privacy

### 18.1 Trace events (minimum, per GEMINI.md §12)

```
run_started → context_loaded → intent_resolved → facts_extracted →
validation_completed → proposal_generated → approval_requested →
approval_received → save_confirmed → run_completed / run_failed / run_paused / run_cancelled
```

Record per event: `run_id`, `trace_id`, `user_id`, timestamp, latency, model/prompt/tool versions, tool name + safely filtered arguments, token usage/cost, validation result, graph transition, stopping reason.

### 18.2 Metrics

- Intent classification accuracy
- Unnecessary clarification rate
- Critical fact retention rate
- Gate 1/Gate 2 approval rate
- Tool-call correctness rate
- Provider retry/failure rate
- Recovery success rate
- p95 latency, mean cost per conversation

### 18.3 Privacy and access controls

- No secrets or unredacted sensitive conversation content in logs.
- Customer identifiers, contact details, sensitive commercial information redacted in reports and logs.
- RLS and tenant boundaries preserved; user can access only their own conversations.
- Retention policy aligned with existing `bolu_conversations` retention (10-active cap, 48-hour grace, scheduled cleanup).
- Users can inspect, correct, and delete their conversation data (aligned with existing RLS model).
- No raw conversation uploads to external evaluation services without explicit authorisation.

---

## 19. Phased remediation roadmap

| Phase | Focus | Recommendations | Dependencies | User approval required? |
|-------|-------|----------------|--------------|------------------------|
| P0 | Context survival | Verify the existing `bolu_messages` persistence path (`useBoluThread`) and its guarantees; add committed task-state persistence only if the verified path does not provide it | Authenticated session (exists); persistence path observed but guarantees UNKNOWN | Yes — database writes |
| P0 | Commercial reasoning | Amount-provenance tracking; commercialScope model | None (pre-processing) | No — design only |
| P1 | Context beyond 24 turns | Key-fact retention re-injected as `contextFacts` | P0 persistence | Yes — if persistence changes |
| P1 | Task ownership | Durable taskId + stage + pendingDecision | None (state change) | No — design only |
| P1 | Streaming resilience | Separate retry types; no buffering-resumption claim | None (client change) | No — design only |
| P2 | Evaluation suite | Regression tests + acceptance criteria (§17.2) | Test infrastructure | No — test code |

### Prioritisation rationale

- **P0 (context survival + commercial reasoning)** addresses the two highest-severity failures (context loss on reload, Tecno price ambiguity) with moderate effort.
- **P1** addresses medium-severity issues with low effort, building on P0.
- **P2** establishes measurable acceptance criteria; no baseline scores claimed.

---

## 20. Trade-offs, risks, and alternatives rejected

| Decision | Rejected alternative | Reason |
|----------|---------------------|--------|
| Single agent + bounded state machine | Multi-agent team / dynamic graph | GEMINI.md §2: no demonstrated need; added complexity unjustified for invoice/quotation scope |
| Structured facts + session state | Vector database / semantic memory | GEMINI.md §9: no demonstrated need; operational cost unjustified |
| Deterministic amount-provenance tracking | LLM-only price-role classification | Amount preservation is deterministic; role interpretation is the only model part |
| Per-turn persistence + bounded message window | Unlimited conversation history | `MAX_TOTAL_LENGTH = 64000` cost bound; summarisation not needed yet |
| Two-gate flow preserved | Collapse Gate 1+Gate 2 | Binding product requirement (task §4) — not a defect |
| Stream buffering + retry | Buffering = stream resumable | Task §H: buffering does not make failed stream resumable; regeneration from persisted state instead |
| Buffering partial output as complete proposal | Present partial output as proposal | Task §H: incomplete output must not be presented as complete |

### Risks

| Risk | Mitigation |
|------|------------|
| Amount-provenance misclassification | Deterministic preservation of the original amount and source turn; conflicts surfaced to the user for explicit resolution; no silent reclassification |
| Persistence write latency | Acknowledge only after the required durable write (or durable enqueue) commits; show progress meanwhile. No fire-and-forget durability claim. |
| RLS blocks writes without authenticated user | Already required for Bolu; no new dependency |
| Two-gate changes weaken controls | Rejected; gates preserved as binding requirement |

---

## 21. Open questions requiring user decisions

Reliable task continuity is an established product requirement. Ephemeral in-memory-only state is therefore not an acceptable alternative and is not offered as an option. The remaining questions are implementation decisions that require repository evidence and, where they change approved product behaviour or data architecture, user approval:

1. **Existing persistence path and its actual guarantees:** A `bolu_messages` read/write path exists in `src/lib/ai-assistant/hooks/useBoluThread.ts` (OBSERVATION). Its acknowledgement ordering, durability, reload behaviour, and task-state coverage are UNKNOWN. What guarantees does the existing path actually provide, and which are missing?
2. **Authoritative committed state location:** Where should the committed, versioned task-state record reside so that it is authoritative for recovery (existing message metadata, a new task-state table, or another durable store)? This depends on the answer to (1).
3. **Schema sufficiency and migration necessity:** Can the existing `bolu_conversations`/`bolu_messages` structures represent task state, `proposalVersion`, approval records, and `unresolvedAmbiguities`, or is a schema change demonstrably necessary? A migration requires separate authorization.
4. **Gate 2 cancellation semantics:** If the user cancels at Gate 2, does Gate 1 approval survive (faster re-save, less review) or is it discarded (safer, more friction)? No option is adopted until the user decides.
5. **Evaluation baseline:** No baseline scores exist. Should a baseline-establishment sprint precede release-gate definition?

These are not answered by assumption in this document.

---

## 22. Traceability matrix

| # | Binding requirement / review finding | Design section | Problem addressed | Evidence (OBSERVATION/HYPOTHESIS) | Expected outcome | User approval required? |
|---|-------------------------------------|----------------|-------------------|-----------------------------------|------------------|------------------------|
| T1 | Two-gate approval preserved | §13, §20 | Gates not weakened | Decision (task §4) | No implicit save; explicit approval | N/A (decision) |
| T2 | `Calculations.ts` source of truth | §10, §13 | Bolu not calculating totals | Decision (AGENTS.md §24) | Application calculates whenever calculated values are required (preview and persist) | N/A (decision) |
| T3 | Tenant isolation + `canWrite` | §14 | No auth/RLS bypass | Decision (task §4) | Cross-tenant writes rejected | N/A (decision) |
| T4 | Tecno ₦35,000 first-turn ambiguity | §5, §8, §9 | Amount preserved as `supplied` until clarified | Hypothesis (H1) | No price confirmation before clarification | No |
| T5 | Material ambiguity → focused clarification | §12 | No best-effort financial doc on unresolved material ambiguity | Hypothesis (H5) | Clarification asked; user can cancel/pause | No |
| T6 | Commercial model not conflated | §10 | Labour/transport not auto separate lines | Hypothesis (H1) | `commercialScope.includedActivities` prevents double-counting | No |
| T7 | Task ownership (multi-task) | §8.4 | Messages not assumed same task | Hypothesis (H2) | Correct task identified per message | No |
| T8 | Persistence consistency guarantees | §15 | Ordering, idempotency, stale updates | Observation (V1) + hypothesis (H4) | Consistent state across reload | Yes (database writes) |
| T9 | Streaming not claimed resumable | §16 | Buffering ≠ resumable | Observation (V6) | Regeneration from persisted state | No |
| T10 | Regression acceptance criteria | §17 | 15 measurable cases | Unknown (no tests) | Pass/fail determinable | No |

---

## Final assessment

**Status: Completed (design-only; final correction pass applied).**

This final correction pass was limited to this report. It made the following corrections in place:

1. **Commercial amount roles** — §8.1 now distinguishes commercial scope, document representation, user-supplied amount, and calculated amount. The non-overlap invariant (an amount is billable in `items[]` or `charges[]`, never both; `suppliedTotal` is never added) and the reconciliation procedure against `Calculations.ts` are defined in §10.1–§10.2.
2. **Tecno sequence** — §5, §9.3, and §17.2 case 1 now use all four turns: turn 2 does not resolve the amount role, turn 3 establishes the all-in price, and turn 4 reinforces one service invoice. No proposal is generated after turn 2.
3. **Regression case 2** — §17.2 case 2 now requires clarification before treating "Repair work, labour and transport 35k" as an inclusive price.
4. **Persistence and acknowledgement** — §15.2 defines four guarantee levels, acknowledgement rules, failure handling, and recovery authority. Raw messages are evidence, not deterministic reconstruction; re-interpretation is a new attempt.
5. **Suspended state** — §8.2 includes `stage: 'suspended'` with `suspendedFrom`; §8.4 defines suspendable stages, retained state, resume/restore rules, approval validity, staleness, and how suspension differs from cancellation and abandonment.
6. **Approval transitions** — §13.1 is now a transition table covering proposal generation, corrections in `proposing`/`awaiting-gate1`/`awaiting-gate2`, both approvals, save failure, stale Gate 2 confirmation, Gate 2 cancellation, suspension, resume, and cancellation. Both approvals bind to the exact `proposalVersion`. Gate 2 cancellation remains an explicit unresolved product decision.
7. **Model vs deterministic boundary** — §9.1 and §14.1 assign semantic amount interpretation to the model and preservation/validation (amount, provenance, source turn, role, validation status, calculation relationship) to deterministic code.
8. **Calculation and Gate 1 expectations** — §7.1, §10, §13.2, and §17.2 cases 10–11 now treat `Calculations.ts` as authoritative whenever calculated values are required (preview and persistence), and assert no business-document persistence at Gate 1 rather than no database writes of any kind.
9. **Open questions** — §21 removes ephemeral in-memory-only state as an option and retains the existing persistence path/guarantees, authoritative state location, schema sufficiency/migration, Gate 2 cancellation, and evaluation baseline as unresolved.
10. **Human escalation** — §16.3, §16.6, §18.1, and §20 no longer promise an unverified escalation channel; they define honest failure reporting and recoverable retry/pause/cancel behaviour.

**Documentation-level verification performed:**
- Cross-checked the schema (§8.2), suspended lifecycle (§8.4), transition table (§13.1), Tecno walkthrough (§9.3), commercial examples (§10), regression cases (§17.2), persistence guarantees (§15.2), and open questions (§21) for internal consistency.
- Confirmed each required correction appears in at least one section.
- Confirmed the only file edited was this report.

**Not performed:** No code tests, typecheck, build, database, deployment, or production verification. No runtime behaviour is claimed.

**Evidence limitations:** Historical conversation data was inaccessible (HTTP 401; RLS requires an authenticated session). Behavioural findings remain hypotheses from static code analysis, clearly marked as such. No baseline scores are claimed. No regression case is marked passed without an actual test result. A `bolu_messages` persistence path was observed in `useBoluThread.ts` during this pass, but its guarantees remain UNKNOWN.

**Unresolved product decisions:** Gate 2 cancellation semantics; existing persistence path guarantees; authoritative task-state location; schema sufficiency/migration necessity; evaluation baseline (§21).

**Pre-existing Git changes (not touched by this task):** Modified `src/components/app/AppShell.tsx`, `src/hooks/useInvoiceEditableState.ts`, `src/lib/designLabPreviews.ts`, `src/pages/InvoiceFormPage.tsx`; untracked `.perch/mcp.json.bak`, `.sidebar-lab-harness/`, `docs/integrations/GEMINI.md`, `docs/reports/bolu-conversation-quality/` (contains this report), `docs/reports/general/2026-12-05-panelo-sidebars-add-investigation.md`, `src/components/design-lab/sidebar-lab/`, `src/pages/SidebarLabExperiment.tsx`. No application code, database, migration, provider, or infrastructure changes were made by this task.

Implementation remains subject to separate explicit user authorization.
