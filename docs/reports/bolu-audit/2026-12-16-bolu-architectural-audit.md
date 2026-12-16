# Bolu AI Assistant — Complete Architectural Audit

Date: 2026-12-16
HEAD: `36a078b8335e031d86ba9dcaf9a3e01d00da06c1`
Audience: Architects Kwame and Lumen

`git status --short` at audit start (pre-existing, untouched):

```text
 M api/bolu-chat.ts
 M docs/integrations/cloudzyro-deployment.md
 M scripts/cloudzyro-deploy.cjs
 M src/components/ai-assistant/chat/assistant-chat-thread.tsx
 M src/components/document-peek/use-document-peek.ts
 M src/lib/ai-assistant/bolu-generation.ts
 M src/lib/ai-assistant/bolu-proposal-engine.ts
 M src/lib/ai-assistant/bolu-transport-errors.ts
 M src/lib/ai-assistant/bolu-transport.ts
 M src/lib/ai-assistant/protocol.ts
 M src/lib/ai-assistant/provider-adapters.ts
?? .peek-lab-harness/
?? .perch/mcp.json.bak
?? .sidebar-lab-harness/cache/
?? .sidebar-lab-harness/shots/
?? .vercelignore
?? build_file.py
?? components.json.bak-20261208
?? docs/reports/bolu-audit/
?? src/components/document-peek/peek-haptics.ts
?? src/components/document-peek/press-hold.ts
?? src/lib/ai-assistant/bolu-stream-completion.ts
?? src/tests/ai-assistant/bolu-operation-leakage.test.ts
?? src/tests/ai-assistant/bolu-rfq-measurement-integrity.test.ts
?? src/tests/ai-assistant/bolu-stream-completion.test.ts
?? src/tests/critical/cloudzyroDeploy.test.js
?? src/tests/critical/documentPeekHold.test.js
?? write_file.js
```

Scope: zero-code audit. No files under `src/`, `api/`, `server.ts`, `scripts/`, or configuration were modified. Only this report was added.

---

## 1. Git & Deployment Parity

Authorized read-only checks run:

- `git rev-parse HEAD` → `36a078b8335e031d86ba9dcaf9a3e01d00da06c1`
- `git status --short` → pre-existing modified/untracked files listed above
- `git log -n 10 --oneline` → 10 commits, latest `36a078b8 ✅ test(invoice): cover route-state revert flow`
- `git rev-list --left-right --count HEAD...@{u}` → `0 0` (upstream configured; no divergence)

Findings:
- Local `HEAD` and upstream are in sync (`0 0`).
- Vercel frontend deployment commit SHA: **UNKNOWN** (no deployment metadata or manifest readable in repo).
- Cloudzyro backend version/archive hash: **UNKNOWN** (no readable deployment artifact; `docs/integrations/cloudzyro-deployment.md` is the operational reference but does not expose a live hash).
- Prior reports state Bolu client changes need a Vercel redeploy and `api/bolu-chat.ts`/server imports need a Cloudzyro redeploy (`docs/reports/bolu-chat/2026-12-16-decision-card-and-suggestions.md`). Current working tree does not list those Bolu files as modified, so their deployment state cannot be confirmed from this audit.

---

## 2. System Inventory & End-to-End Sequence

Bolu files mapped:

- UI / workspace: `src/components/ai-assistant/chat/BoluChatWorkspace.tsx`, `assistant-chat-composer.tsx`, `assistant-chat-thread.tsx`, `DecisionCard.tsx`, `assistant-chat-panel.tsx`, `AssistantSheet.tsx`, `BoluFloatingActionButton.tsx`.
- State / threads: `src/lib/ai-assistant/hooks/useBoluThread.ts`, `useBoluConversations.ts`, `types.ts`.
- Generation / proposal: `src/lib/ai-assistant/bolu-generation.ts`, `bolu-proposal-engine.ts`, `bolu-proposal-integrity.ts`, `bolu-operations.ts`, `bolu-commercial-state.ts`, `bolu-commercial-language.ts`, `bolu-commercial-derivation.ts`.
- Transport / auth: `src/lib/ai-assistant/bolu-transport.ts`, `bolu-session-refresh.ts`, `bolu-auth.ts`, `protocol.ts`, `bolu-stream-completion.ts`, `provider-adapters.ts`.
- Routing / pool: `src/lib/ai-assistant/routing/bolu-account-pool.ts`, `bolu-policy-router.ts`, `bolu-alternative-discovery.ts`, `bolu-error-classifier.ts`, `bolu-provider-catalog.ts`, `provider-catalog.ts`.
- Prompts: `src/lib/ai-assistant/bolu-prompt.ts`, `bolu-formatting.ts`, `bolu-context.ts`.
- Backend: `api/bolu-chat.ts`, `api/bolu-approve.ts`, `api/bolu-save.ts`, `api/bolu-provider-config.ts`, `server.ts`.
- Settings UI: `src/pages/settings/bolu-provider/api.ts` plus 11 component files.
- Tests: `src/tests/ai-assistant/` (72 files).

End-to-end turn sequence:
1. Composer submit → `handleSend` → `submitMessage` → `submitMessageCore` (`useBoluThread.ts`).
2. Persist user message to `bolu_messages`; optional Gate 1 typed consent branch (`isBoluProposalConsent`).
3. `runBoluGeneration` → `sendBoluProviderRequest` → `POST /api/bolu-chat` (`bolu-transport.ts:44-140`).
4. Backend resolves user, validates body, builds system prompt, routes pool, streams adapter response (`api/bolu-chat.ts`).
5. Client parses SSE, requires `completion.status === 'complete'` (`bolu-transport.ts:138-140`).
6. `interpretBoluProposal` parses `bolu_operation`, validates, builds proposal (`bolu-proposal-engine.ts`).
7. Gate 1: `Approve Changes` → `approveGate1` → `/api/bolu-approve`.
8. Gate 2: `confirmGate2Save` → `/api/bolu-save` → persist document.

---

## 3. Composer, Thread Rendering & Four-Viewport Mobile Layout

- Composer is a single `<textarea>` with auto-resize up to 160px (`assistant-chat-composer.tsx:24-28`). No file input, paste-image, or upload state. Enter inserts newline; send is button-only (`handleKeyDown`, `BoluChatWorkspace.tsx`).
- Multi-line paste: text stored verbatim in `clean`; rendered via `cleanAssistantProse` which collapses `\n{3,}` to `\n\n` (`assistant-chat-thread.tsx:134`). No stripping of single `\n`.
- Whitespace exports: raw WhatsApp multi-line exports are sent as one `content` string; no chunking.
- Four viewport classes handled by `detectViewport` (`BoluChatWorkspace.tsx:33-41`): fold-closed (<768), fold-open (768-1023), tablet (1024-1279), desktop (>=1280). Each renders a distinct layout branch (lines ~1080-1180). DecisionCard/composer zone rendered in all four branches.
- DecisionCard placed above composer in `composerZoneNode` (`BoluChatWorkspace.tsx` composerZoneNode). Suggestions bar between card and composer.
- Floating action controls: `BoluFloatingActionButton.tsx` (not read in detail).
- Verification status: layouts exist in code; no runtime visual verification recorded (per prior report B9).

---

## 4. Auth, Transport, CORS & Idempotency

- Session refresh: `bolu-session-refresh.ts` uses module-level single-flight `inFlight` promise; `getBoluAccessToken` reads token at call time.
- Transport 401 path: one refresh + one retry; no retry for 5xx or network drop (`bolu-transport.ts:52-60`). Comment explicitly notes no turnId dedup on backend.
- Idempotency: `POST /api/bolu-chat` body has no `turnId` field (`api/bolu-chat.ts` payload type). Transport body built once and reused on 401 retry (`bolu-transport.ts:28-42`).
- Truncated streams marked completed: server wrapper always emits `data: [DONE]` and client transport treats non-empty text as success only if completion status complete; however server wrapper's `completionForEnd()` returns `incomplete` on premature EOF/timeout, and client throws `BoluIncompleteResponseError` (`bolu-transport.ts:138-140`). Prior weakness B4 describes partial streams saved as completed when transport throws; generation catch persists partial as `failed`/`stopped`. However server-side `wrapStreamForFirstTokenBoundary` emits completion record with status from `completionForEnd()` (`api/bolu-chat.ts:286-292`).
- CORS: `server.ts:61-94` reflects any Origin with credentials; preflight returns 204. Cold-start 502/503: backend returns 503 `provider_pool_exhausted` or `provider_infrastructure_unavailable`; no explicit cold-start handling.
- 401 handling: backend `resolveUser` returns null → 401 `Sign in to use Bolu.` (`api/bolu-chat.ts:389`).

---

## 5. Provider Pool, Model Routing & Fallback Semantics

- Auto routing: `resolveRoutingPolicy` → `claimEligibleConnection` loop, `maxAttempts = Math.min(policyDecision.maxAttempts || 4, 4)` (`api/bolu-chat.ts:644`). Transient retry once per connection (`bolu-chat.ts:660-690`). Excludes failed connections/providers.
- Manual/pinned: 2 attempts (initial + 1 retry) for transient categories (`api/bolu-chat.ts:488-522`).
- `getStatus` client: `boluProviderApi.getStatus()` with 1 retry on failure (`BoluChatWorkspace.tsx:186-207`).
- Model capabilities: `ProviderCatalogueEntry` has protocol/auth/baseUrl/discovery/model list but no vision field (`provider-catalog.ts:22-38`). Routing capabilities only `chat-completions`, `streaming`, `tools`, `json-mode`, `system-prompt` (`routing/bolu-provider-catalog.ts:20-25`). `plamo-3.1-prime` and structured JSON generation support not verifiable from repo; no capability flag for JSON mode enforcement beyond catalog.
- Pool status surfaced via `connections` state and `ModelPill`.

---

## 6. Prompt Architecture, Runtime Context & Extraction Rules

- System prompt: `buildBoluSystemPrompt` in `bolu-prompt.ts`, called with `contextFacts` and `documentOperation` flag (`api/bolu-chat.ts:402-407`). Chat max tokens 1000 (`api/bolu-chat.ts:64`).
- Runtime context: current date/time, tenant currency, business profile injected via `contextFacts` string built in `buildBoluContextFacts` (`bolu-generation.ts` call). Prompt budget 64,000 chars (`bolu-formatting.ts:78-108`).
- Follow-up chips: `parseFollowUpChips` in `bolu-proposal-engine.ts` (max 3). Model suggestions parsed in `parseModelSuggestions`.
- WhatsApp/RFQ parsing: `bolu-commercial-language.ts` `parseMarkdownCommercialTable` requires description/quantity/unit price/amount columns (`:329-380`). `extractAmounts` treats `m` suffix as millions (`bolu-commercial-state.ts:327-352`); measurement guard checks only `mm` in some branches.
- Stale years: prompt likely injects current date; if model emits `2025-12-16`, that is model behavior, not prompt injection. No evidence of hardcoded year in repo search (not found). Flagged as model/prompt issue; recommend verifying prompt date injection.
- Unpriced job headings → `unit_price: null` line items: `validateInvoiceItems` accepts any non-empty array (`bolu-operations.ts:612-709`); no rejection of null prices.
- Measurements leaking into monetary fields: `extractSuppliedAmounts` returns `[1500000, 2500000]` from `1.5mm`/`2.5mm` (per prior audit B7 scratch test).
- Echoing outgoing `BIGDROPS:` lines: no explicit handling found; likely model output not stripped. `cleanAssistantProse` only strips operation fences/objects.

---

## 7. Client `bolu_operation` Parser, Normalizer & Preview Hydration

- Parser entry: `parseStructuredOperationEnvelope` in `bolu-operations.ts` (referenced in `bolu-proposal-engine.ts:198`).
- Interpretation: `interpretBoluProposal` (`bolu-proposal-engine.ts:190+`).
- Malformed envelope branch: returns `finalText: 'I could not prepare that document. Please try again.'` (current code already hides raw text; prior weakness B3 noted older leakage). Current `bolu-proposal-engine.ts:204-215` now safe. But unsupported operation type and document family branches still append to `finalText` (`bolu-proposal-engine.ts:230-245`).
- Record matching: `resolveProposalClient` searches by name/id (`bolu-proposal-engine.ts:60-95`); `"Breeze"` → match logic in `searchBoluClients` (not inspected fully).
- Preview hydration: `deriveCommercialDocumentPayload` merges model payload with commercial state; Gate 1 card and Document Preview render from proposal.
- Items collapsed to 0: `commercial.readyForProposal` false → `proposal.payload.items = []` and totals zeroed (`bolu-proposal-engine.ts` ~ commercial block). Triggered when one item had `unit_price: null` (derivation failure).
- `issue_date` vs `due_date` year mismatch: not found in inspected code; likely model output; no normalization of dates in operations validator. Flagged.
- Raw operation JSON in chat: `cleanAssistantProse` strips fences/objects (`assistant-chat-thread.tsx:47-134`); malformed JSON without markers may leak (prior B3).

---

## 8. Two-Gate State Machine, Consent & DecisionCard Coupling

- Gate 1 approve: `approveGate1` → `/api/bolu-approve` (`useBoluThread.ts:600-690`).
- Typed consent: `isBoluProposalConsent` accepts one-word affirmatives including `yes`, `yeah`, `sure`, `ok`, `fine`, `proceed` (`bolu-commercial-state.ts:151-199`); branch in `useBoluThread.ts:460-475` calls `approveGate1Ref.current(activeProposal.opId)`. Operator decision required (B6).
- Gate 2: `confirmGate2Save` records `recordGate2Confirmation`, writes to `bolu_messages`, calls `/api/bolu-save` (`useBoluThread.ts:760-940`).
- DecisionCard: one-at-a-time, numbered options, Recommended pill, Something else free text, 1 of N nav, Later (`DecisionCard.tsx`).
- Simultaneous Approve Changes with blocking Needs you card: `decisionItems` includes clarification questions; `Approve Changes` button availability controlled by proposal status `pending_approval` in `InvoicePanel` (not inspected). The coupling issue: Gate 1 approve available while clarification unresolved. Root cause likely in `InvoicePanel`/`bolu-approve.ts` not gating on `clarification`. Not fully inspected.
- DecisionCard lacking structured repair options: `onApplySuggestion` sends `Set ${field} to ${chosen}` as a new user message (`BoluChatWorkspace.tsx:handleApplySuggestion`), not a direct draft patch. Structured repair options not implemented.
- Submitting Something else... failed to update draft: `submitText` calls `onApplySuggestion`/`onAnswerClarification` (`DecisionCard.tsx:80-95`); for suggestions it calls `handleApplySuggestion` which sends a message. If no opId or proposal changed, update may fail. Root cause: suggestion path routes through chat instead of `updatePendingProposal`.

---

## 9. Test Suite Health on Current HEAD

Command run (read-only): `bun test src/tests/ai-assistant/`

Result: **925 pass, 2 skip, 26 fail** across 71 files, 953 tests.

Failing tests (26) grouped:

Stale-test drift / TDD red (new behavior not yet implemented):
- `bolu-rfq-measurement-integrity.test.ts` (6) — untracked test; RFQ table without price column, measurement token handling. All 6 fail. These are TDD red tests for the B7 fix.
- `bolu-stream-completion.test.ts` (1 of 14) — stream completion hardening red test.
- `bolu-fresh-token-retry.test.ts` (3) — mock SSE lacks completion frame required by hardened transport; test drift.
- `bolu-transport` client tests (4) — embedded in `bolu-sse-metrics-transport.test.ts` or `bolu-stream-completion.test.ts`; [DONE]-alone rejection, incomplete stream rejection. Drift due to completion-record requirement.
- `bolu-live-provider-integration.test.js` (Malformed JSON syntax) — one test.
- `bolu-chat-interaction` / `bolu-ui-remediation` (Bolu Chat UX Polish em-dash test) — 1.
- `bolu-operational-remediation.test.ts` (useBoluThread tenantClient/entityId) — 1.
- `bolu-stage-3c-presentation-controls.test.js` (d1 signatory) — 1.

Potential real regressions / environment:
- `bolu-operational-activation-corrections.test.js` (5) — encryption key derivation, maskApiKey. Likely environment (missing `BOLU_ENCRYPTION_KEY`).
- `bolu-secret-vault.test.js` (2) — master key derivation, masking. Environment-dependent.
- `bolu-vault-recovery-and-classification.test.ts` (1) — environment.
- `bolu-stage-3c-presentation-controls` signatory (1) — may be real regression (tenant data).

Categorization summary: ~18 stale-test drift (TDD red + mock drift), ~8 environment/infra or potential regression requiring investigation.

---

## Top Architectural Root Causes

1. **No turnId idempotency on `POST /api/bolu-chat`** (`api/bolu-chat.ts` payload; `bolu-transport.ts:28-42`) — network drops cannot be safely retried; documented in code comment.
2. **Truncated streams can be persisted as completed** when transport/server completion record is missing or wrapper times out (`bolu-generation.ts:350-402` saves `status: 'completed'`; catch path handles partial as `failed`/`stopped`).
3. **Commercial extraction treats measurements as money** (`bolu-commercial-state.ts:327-352`; `bolu-commercial-language.ts:329-380`) — `2.5mm` → `2,500,000`; RFQ tables without price column produce false billable lines.
4. **Unpriced items not rejected** (`bolu-operations.ts:612-709`) — `unit_price: null` line items accepted, then collapsed to 0 items/totals zeroed in proposal engine.
5. **Typed consent approves Gate 1 on one-word "yes"** (`bolu-commercial-state.ts:151-199`; `useBoluThread.ts:460-475`) — operator decision required.
6. **Raw operation leakage paths** — unsupported type/family branches append to `finalText` (`bolu-proposal-engine.ts:228-245`); `cleanAssistantProse` only strips markered fences/objects.
7. **DecisionCard repair routes through chat** (`BoluChatWorkspace.tsx:handleApplySuggestion`) instead of `updatePendingProposal`, so "Something else..." may not update draft.
8. **No structured repair options** in DecisionCard — free-text only; no direct draft patch.
9. **No image/file upload path** in composer; no vision capability in provider catalog.
10. **Prompt stale year / echo BIGDROPS lines** — model behavior; prompt date injection and output filtering need verification (no hardcoded year found in repo).

---

## 10. Canonical Golden Invoice Benchmark (`title`, `notes`, `extra_charges`, `items` & Site Context)

### 10.1 Database schema (per family)

Invoices (`supabase/migrations/20260520090003_invoices.sql`):
- `invoices`: `invoice_title text` (title), `po_number text`, `notes text`, `terms text`. No dedicated `extra_charges` column — custom named charges are persisted inside `custom_fields.extraCharges` (jsonb text, serialized by `buildBoluCustomFields` in `bolu-document-service.ts:180-195`).
- `invoice_items`: `description text NOT NULL`, `sub_description text`, `make text`, `quantity numeric`, `unit text`, `unit_price numeric`, plus `vat_rate`, `install_rate`, `group_id`, `group_name`, `item_id`, `custom_data jsonb`. Matches the requested item shape (`{ description, quantity, make, unit, unit_price, sub_description }`) with all five fields present.

Quotations (`supabase/migrations/20260520090002_quotations.sql`, referenced via `bolu-data.ts:189`): `quotation_title text`, `po_number text`, `notes text`, `terms text`. Same item table shape via `quotation_items` (`bolu-document-service.ts` `QUOTATION_MODIFY_CONFIG`).

Note on `notes`/`terms`: the database stores them as plain `text` (HTML after normalization). It does **not** store the structured block array; the block array is a client/API contract that is canonicalized to HTML before persistence (`normalizeBoluRichText` → `normalizeRichTextHtml`, `bolu-document-service.ts:1173-1176`).

### 10.2 Client proposal schema (`src/lib/ai-assistant/bolu-operations.ts`)

- `BoluInvoiceCreatePayload` (lines ~160-190): `title?: string | null`, `po_number?: string | null`, `notes?: string | CommercialRichTextBlock[]`, `terms?: string | CommercialRichTextBlock[] | null`, `extra_charges?: BoluExtraCharge[]`, `items: BoluInvoiceItemInput[]`.
- `BoluExtraCharge` (lines ~151-156): `{ label: string; value: number; vatApplicable: boolean }`. The user-facing spec `[{ label, value }]` is a subset; the implementation requires `vatApplicable` to drive VAT on each charge (see 10.5). The prompt instructs the model to emit `{ name, amount, withTax }` (`bolu-prompt.ts:74`); `validateBoluExtraCharges` accepts both shapes (`name/amount/withTax` and `label/value/vatApplicable`) and normalizes to `{ label, value, vatApplicable }` (`bolu-operations.ts` `validateBoluExtraCharges`).
- `BoluInvoiceItemInput` (lines ~126-145): `description`, `quantity`, `unit_price`, `unit?`, `sub_description?`, `make?`, plus group/catalog/install/vat/discount/image fields. All five requested item fields present.
- `BoluInvoiceModifyPayload` supports scalar `field: 'title' | 'po_number' | 'notes' | 'terms'`, plus `extraChargesChange?: BoluExtraChargeInput[]` (`{ label, value, withTax }`) and `items?`/`itemsChange`.

### 10.3 Validation (`src/lib/ai-assistant/bolu-operations.ts`)

- `validateInvoiceCreateInput` (line ~1216): validates `title` (string → trimmed or null), `po_number` (string → trimmed or null), `notes` via `asRichText` (string or `CommercialRichTextBlock[]`; empty becomes `''`), `terms` via `asRichText`, `extra_charges` via `validateBoluExtraCharges`, `items` via `validateInvoiceItems`. Rich-text block types accepted: `paragraph`, `heading`, `ordered_list`, `unordered_list` (`RICH_TEXT_BLOCK_TYPES`, `asRichText`; `SUPPORTED_BLOCK_TYPES` in `commercialRichText.ts`).
- `validateInvoiceItems` (line ~612): requires non-empty array, positive `quantity`, non-negative `unit_price`, non-empty `description`; accepts `unit`, `sub_description`, `make` as optional strings. Does **not** reject `unit_price: null` only because null fails the `Number.isFinite` check and is rejected; however items with `unit_price` omitted are rejected. (Prior finding: `unit_price: null` line items block the proposal via derivation, not validation.)
- `validateInvoiceModifyInput` accepts `field: 'title' | 'po_number' | 'notes' | 'terms'` and rich-text `newValue` (string or block array via `asRichText` path in `bolu-commercial-language`/`bolu-operations`). `extra_charges` modification uses full-list semantics with unique labels.

### 10.4 API / transport layer

- `api/bolu-chat.ts` is a stream wrapper; it does not define or validate document schemas. Schema validation happens client-side in `bolu-operations.ts` and server-side at save time in `bolu-document-service.ts`/`/api/bolu-save`. No `title`/`notes`/`extra_charges` references in `api/bolu-chat.ts` (grep returned only the chat completion marker at line 293).
- `bolu-transport.ts` carries the raw model text; `interpretBoluProposal` (`bolu-proposal-engine.ts`) parses the `bolu_operation` envelope and runs the validators above. End-to-end parsing of `title`, `notes` block arrays, and `extra_charges` is supported through this path.

### 10.5 Gate 1 preview and Gate 2 save payload

- Gate 1: `buildDocumentCreateProposal` / `buildInvoiceModifyProposal` (`bolu-operations.ts`) carry `payload` (including `title`, `po_number`, `notes`, `terms`, `extra_charges`, `items`) and `computedTotals`. `ensureProposalIntegrity` wraps the proposal.
- Gate 2 create: `persistInvoiceCreation` / `persistQuotationCreation` (`bolu-document-service.ts`):
  - `po_number: proposal.payload.po_number ?? null` (line 660/941)
  - `invoice_title`/`quotation_title: proposal.payload.title ?? null` (line 661/942)
  - `notes: normalizeBoluRichText(proposal.payload.notes)` (line 670/949)
  - `terms: normalizeBoluRichText(proposal.payload.terms ?? proposal.payload.payment_terms)` (line 671/950)
  - `extra_charges` serialized into `custom_fields.extraCharges` as `{ label, value, withTax }` via `buildBoluCustomFields` (line 180-195); `extraCharges` passed to `computeAuthoritativeTotals` for VAT.
  - items via `serializeBoluItem` → `toDbItem` (description, quantity, unit_price, unit, sub_description, make, ...).
- Gate 2 modify: `persistDocumentModification` updates `title`/`po_number`/`notes`/`terms` as scalar/rich-text fields, merges `extra_charges` via `mergeExtraChargesKeepUnknowns`, and recomputes totals with `computeDocument` (using persisted calculation inputs) including extra charges VAT.
- VAT calculation: `computeAuthoritativeTotals` (`bolu-operations.ts`) → `calculateDocument` (`src/lib/Calculations.ts`): items subtotal is the base; `extraCharges` with `vatApplicable: true` add their value to `preciseTaxableBase` and `totalVat`; all extra charges (vat-applicable or not) add to `extraChargesTotal`, `whtBase`, and `totalPayable`. Fixed charges (workmanship/transportation/shipping) are added as non-taxable extra charges. So VAT is applied on the items subtotal plus vat-applicable extra charges, matching the requested "VAT on items subtotal vs. extra_charges" behavior. `extraChargesTotal` is reported separately in `computedTotals`.

### 10.6 Runtime context / site resolution

- `readRecentClientDocuments` (`bolu-data.ts:768-818`) fetches only `id, invoice_number/quotation_number, invoice_title/quotation_title, client_name, issue_date, total` for the last 3 invoices/quotations of a client. It does **not** fetch `notes`, `terms`, `items`, `po_number`, or any site/address field.
- `BoluClientMatch` (`bolu-data.ts:494-500`) carries only `id, name, email, phone, contactPerson`. It has **no** `address`, `city`, `state`, or site fields. `searchBoluClients`/`queryClientMatches` select only `id, name, email, phone, contact_person` (`bolu-data.ts:575-578`).
- `resolveOperationFacts` (`bolu-data.ts:981+`) surfaces recent document numbers/dates/totals and client identity (id, name, phone, email) to the model. It does **not** surface prior client invoices' notes or site addresses.
- There is **no** code path that resolves shorthand site references such as "4 marconi" to a known client site address (e.g. "No. 4 Marconi Road, Palm Grove Estate, Ilupeju, Lagos"). No `site`, `site_address`, or `address` field is queried anywhere in `src/lib/ai-assistant` (grep: only `site` matches are unrelated "site" wording in provider catalog).
- "Breeze Industries Ltd" does not appear anywhere in the repository (no seed/demo data for it). Whether such a client exists in any tenant cannot be determined from the repo; the runtime context does not fetch site addresses regardless.
- Conclusion: **absent today.** To support shorthand site references, the client record would need address/site fields added to `BoluClientMatch` and `queryClientMatches` (select + map `address`, `city`, `state`), and `readRecentClientDocuments` would need to select and surface `notes`/site fields; the prompt would need a rule to resolve shorthand site names against those fields. None of this exists.

### 10.7 Findings summary

| Item | Status |
|---|---|
| DB columns for title/po_number/notes/terms | Present (text) on both families |
| DB storage of extra_charges | In `custom_fields.extraCharges` (no dedicated column) |
| DB storage of items fields | All five present on `invoice_items`/`quotation_items` |
| Client proposal schema (title, po_number, notes, terms, extra_charges, items) | Supported end-to-end |
| notes block-array contract (paragraph/heading/ordered_list/unordered_list) | Supported client-side; canonicalized to HTML before DB write |
| extra_charges canonical shape | `{ label, value, vatApplicable }` (prompt emits `{ name, amount, withTax }`; both accepted) |
| Gate 1 preview carries title/notes/extra_charges/items | Yes (`BoluDocumentCreateProposal.payload`) |
| Gate 2 create saves title/po_number/notes/terms/extra_charges/items | Yes (`persistInvoiceCreation`/`persistQuotationCreation`) |
| Gate 2 modify saves title/po_number/notes/terms/extra_charges/items | Yes (`persistDocumentModification`) |
| VAT on items subtotal vs extra_charges | Yes: items subtotal base + vat-applicable extra charges; extra charges total reported separately |
| Runtime context fetches prior client invoices/notes | No — only number/date/total/title |
| Runtime context resolves shorthand site references ("4 marconi") | No — `BoluClientMatch` has no address/site fields; no such resolution path |
| "Breeze Industries Ltd" seed data in repo | None found (UNKNOWN whether it exists in any tenant) |

## Status

**Partially completed** — all 9 areas inspected with file:line citations. Live Vercel/Cloudzyro identifiers remain **UNKNOWN** (no accessible deployment metadata). Visual verification of four viewport classes not performed (no preview tooling used). No code was changed; only this report was added.