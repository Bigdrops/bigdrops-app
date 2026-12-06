# Bolu Stage 2 Closure: Runtime Reachability, Tax Ownership and Discount Timing

**Date:** 2026-12-06
**Type:** Targeted investigation and authorised Stage 2 remediation
**Status:** Partially completed
**Repository:** `C:\Users\DELL\Desktop\bigdrops-app`

**Evidence key:** DECISION = approved requirement; OBSERVATION = verified source/test behaviour; PROPOSAL = not implemented; UNKNOWN = not established.

---

## 1. Runtime reachability (Gap A)

### 1.1 Method

Repository-wide search for `bolu-runtime`, `createBoluRuntime`, `useBoluAssistant`, `BoluRuntimeState`, `BoluRuntimeAction`, `boluConversationReducer`, `createBoluConversationState`, `nextRequestId`, then caller tracing through `src/` and `src/tests/`.

### 1.2 Classification

| Export / entry point | Classification | Evidence |
|----------------------|----------------|----------|
| `createBoluRuntime` | Reachable from live code | `src/components/ai-assistant/BoluAssistantProvider.tsx:4,29` |
| `runtime.open` | Reachable from live code | `BoluAssistantProvider.tsx:43-47` (summon); `DashboardAssistant.tsx:5`; `BoluFloatingActionButton.tsx:35` |
| `runtime.getState`, `runtime.subscribe` | Reachable from live code | `BoluAssistantProvider.tsx:37-41` (`useSyncExternalStore`) |
| `runtime.applyContext` | Unreferenced in live code | No caller outside `bolu-runtime.ts` / tests |
| `runtime.submit`, `suggest`, `searchRecords`, `selectRecord` | Reachable only through tests/development utilities | Only consumers of `useBoluAssistant().runtime` are `DashboardAssistant.tsx:5` and `BoluFloatingActionButton.tsx:35`, which use `open`/`isOpen`; `AssistantSheet.tsx:27` would use them but has no render site |
| `runtime.approveProposal`, `rejectProposal`, `confirmSave`, `cancelSave`, `stop` | Reachable only through tests/development utilities | Same evidence; exercised by `bolu-operations.test.js` and `bolu-live-provider-integration.test.js` |
| `boluConversationReducer`, `createBoluConversationState`, `nextRequestId` | Reachable from live code via `bolu-runtime`; also tests | `bolu-runtime.ts:36-38`; reducer tests |
| `BoluRuntimeState`, `BoluRuntimeAction`, `BoluMessage` | Compile-time only | Type imports in provider, `AssistantSheet.tsx`, tests |

### 1.3 Conclusion

- **OBSERVATION:** No live application component calls the legacy runtime's document-creation, approval or save methods. The runtime object is exposed through React context, so a future consumer could call them, but none exists in the inspected repository.
- **Gap A on the live path:** `useBoluThread` → `bolu-generation` passes `enforceCommercialState: true`, so the live chat path requires every model financial value to be backed by commercial state.
- **Legacy path:** left unchanged, as instructed. It does **not** enforce commercial derivation. If a new live consumer ever uses `runtime.submit`/`confirmSave`, it would not inherit Gap A enforcement. This is a documented residual, not a current live bypass.
- **UNKNOWN:** production bundles could differ from repository source, but no evidence supports that.

---

## 2. Tax-rate ownership and provenance (Gap C)

### 2.1 Implemented model

**PROPOSAL implemented as OBSERVATION:** `BoluTaxInput` in `src/lib/ai-assistant/bolu-commercial-state.ts` records:

- `taxType` (`vat` | `wht`);
- `rate` and `rateType`;
- `applicability` (`applies` | `does-not-apply` | `unknown`);
- `provenance` (`supplied` | `clarified` | null);
- `sourceTurn`;
- `clarificationOutstanding`.

### 2.2 Rules implemented

- Only explicit user statements create or change tax inputs: `VAT 7.5%`, `7.5% VAT`, `including VAT`, `no VAT`, `WHT 5%`, `no WHT`.
- A tax rate already in state is reused on later turns.
- `VAT applies` without a rate produces one focused question: “What VAT rate applies?”.
- On the live path (`enforceTaxOwnership`), the derived payload sets VAT/WHT from state. A model-supplied VAT or WHT value without state provenance blocks the proposal with a discrepancy.
- No VAT/WHT input means the derived payload explicitly sets the rate to `0` instead of inheriting the `7.5` calculation default. `Calculations.ts` still performs all tax arithmetic.
- A tax change clears an affected discount-timing clarification.

### 2.3 Limitations

- WHT is parsed as a percentage only; a user-supplied fixed WHT amount is not parsed and would be blocked pending clarification.
- The regexes cover ordinary phrasing, not every possible tax sentence.
- Tax applicability is not inferred from the tenant's document configuration; the task forbids inventing statutory rules.

---

## 3. Discount timing

### 3.1 Implemented rules

- Explicit `before VAT`/`after VAT` (or `before tax`/`after tax`) is stored on `discountTiming` with provenance and source turn.
- A clarified timing is reused while the discount and tax treatment are unchanged.
- `reconcileBoluDiscountTiming` compares two totals produced by `Calculations.ts`:
  - if they differ materially and timing is unknown → one focused question comparing the two payable amounts; readiness blocked;
  - if they do not differ → no question, and the existing document convention (`before_tax`) is recorded explicitly rather than left to a silent calculation default.
- A changed discount amount or changed tax treatment clears the prior timing.

### 3.2 Limitation

**UNKNOWN:** whether the proposal preview visibly explains the established timing. The payload carries `discount_timing`, but no browser run was performed, so the presentation requirement is not verified.

---

## 4. Pre-change regression baseline

**UNKNOWN / unavailable.**

- `HEAD` is `a67aa8c1 🐛 fix(bolu): keep suggestions hook before closed-state return`.
- The Stage 2 Follow-Up implementation was uncommitted working-tree work. It is not present in `HEAD`, and the working tree has since been modified further.
- The exact pre-change tree cannot be recovered safely without altering the working tree or manufacturing a baseline. No worktree was created.
- Therefore the new regression tests were **not** demonstrated to fail against the original implementation. This limitation is reported, not resolved. No approved alternative baseline was obtained.

---

## 5. Corrected implementation test results

```
node --experimental-loader ./src/tests/resolve-alias.js --test \
  bolu-stage2-commercial-state.test.ts bolu-stage2-gap-closure.test.ts \
  bolu-stage2-tax-discount.test.ts bolu-stage1-approval-binding.test.ts \
  bolu-stage1-approval-token.test.ts bolu-canonical-persistence-and-context.test.js \
  bolu-commercial-and-gate-lifecycle.test.js bolu-commercial-approval-lifecycle.test.ts \
  bolu-operations.test.js bolu-business-context-parity.test.js \
  bolu-advance-thread-flow.test.js bolu-persistence-integrity-remediation.test.js \
  bolu-live-provider-integration.test.js bolu-modify-integrity.test.js \
  bolu-save-diagnostic-edit-remediation.test.ts
→ 280 passed, 0 failed
```

```
node --experimental-loader ./src/tests/resolve-alias.js --test \
  src/tests/ai-assistant/bolu-conversational-behaviour.test.ts \
  src/tests/ai-assistant/bolu-context.test.js
→ 24 passed, 0 failed
```

```
bun run audit:load → completed; pre-existing bloat/query warnings (63 oversized, 8 broad selects, 1 component fetch, 4 heavy limits)
bun run typecheck  → PASS
```

---

## 6. Files changed

| File | Reason |
|------|--------|
| `src/lib/ai-assistant/bolu-commercial-state.ts` | Tax-input ownership/provenance, discount timing, invalidation, discount reconciliation. |
| `src/lib/ai-assistant/bolu-commercial-derivation.ts` | Tax fields and discount timing derived from state; model-invented tax values blocked on the live path. |
| `src/lib/ai-assistant/bolu-proposal-engine.ts` | Discount-timing materiality check; passes tax ownership enforcement. |
| `src/lib/ai-assistant/bolu-generation.ts` | Marks the live path as strict (already present from the prior Stage 2 follow-up; unchanged in this task). |
| `src/tests/ai-assistant/bolu-stage2-tax-discount.test.ts` **(new)** | 13 behavioural tests for tax ownership and discount timing. |
| `src/tests/ai-assistant/bolu-stage2-gap-closure.test.ts` | Gap B Test 3 input made explicit (`including VAT at 7.5%`) because an unknown VAT rate is now a material question. |

No migration, schema change, gate change, approval-token change, permission change, `Calculations.ts` change, or runtime consolidation.

---

## 7. Remaining risks and deferred work

1. **Baseline verification unavailable** (section 4) - Stage 2 cannot be marked Completed under the task's acceptance rule without an approved alternative.
2. **Legacy runtime unenforced** - not live-reachable today; Stage 5 owns consolidation.
3. **Tax phrasing coverage** - heuristic; fixed WHT amounts not parsed.
4. **Discount-timing preview presentation** - not browser-verified.
- **VAT/WHT default change** - the live derived payload now sets tax to `0` when no tax input exists, rather than inheriting `7.5`. This follows “do not assume every invoice needs VAT”; it is a visible product behaviour change.
5. **VAT rate ownership on non-live paths** - the legacy runtime keeps the model/default values.

---

## 8. Stage 2 eligibility

**Stage 2 is not eligible for Completed status in this report.**

- Gap A: enforced on the live path; legacy runtime not live-reachable but unenforced.
- Gap C and discount timing: implemented and tested, with the limitations above.
- Pre-change baseline: unavailable, with no approved alternative.

The implementation is materially stronger, but the task's own acceptance rule requires the baseline evidence or an approved alternative. Neither exists.

---

## 9. Final closure correction (2026-12-06)

**DECISION / OBSERVATION / PROPOSAL / UNKNOWN** are used as defined at the top of this report.

### 9.1 Repository state check

- `HEAD`: `a67aa8c1` (`🐛 fix(bolu): keep suggestions hook before closed-state return`) - unchanged from the state this report describes.
- Uncommitted files include every file listed in section 6 of this report, plus pre-existing unrelated modifications and untracked files (`.gitignore`, `bun.lock`, `package.json`, `server.ts`, UI files, docs, harness directories).
- **OBSERVATION:** No material unexplained difference. The report lists task-attributable files only; the working tree has always contained the broader pre-existing set.
- No Git state was altered.

### 9.2 Previous behaviour

- **Discount timing (OBSERVATION):** `reconcileBoluDiscountTiming` used a flat ₦0.005 materiality threshold. In the non-material case it set `before_tax` with no provenance. The preview rendered `Discount -₦X` but no timing at all (`assistant-chat-parts.tsx:1826-1831`; `assistant-chat-panel.tsx:389-394`).
- **Tax (OBSERVATION):** `BoluTaxInput` existed, but there was no state helper distinguishing unknown, explicit zero, not-applicable and confirmed rate. The derivation converted an absent VAT input to `0` (`global_vat_percent: vatInput?.applicability === 'applies' && vatInput.rate !== null ? vatInput.rate : 0`), which made unknown look like an authoritative exemption. Discount timing in the payload defaulted to `before_tax` when no timing was stored.

### 9.3 Corrected discount-timing disclosure

- **DECISION (pending confirmation):** material when the payable difference is at least **₦1,000 or 1% of the pre-discount payable, whichever is greater**. Implemented in `reconcileBoluDiscountTiming`. The threshold is a product decision the user must confirm; no conflicting repository definition was found.
- **DECISION:** preview wording is `Discount applied before VAT.` / `Discount applied after VAT.` for user-established timing, and `Discount applied before VAT (default; not confirmed).` / `... after VAT (default; not confirmed).` for the non-material convention.
- **OBSERVATION:** `describeBoluDiscountTiming` returns the plain wording only when `discountTimingProvenance` is set; a defaulted convention carries no provenance and is labelled unconfirmed.
- Explicit and previously clarified timing are preserved; changed discount amounts or tax treatment clear them.

### 9.4 Corrected tax-state representation

- **OBSERVATION:** `describeBoluTaxState` now returns exactly `unknown`, `explicit-zero`, `not-applicable` or `confirmed-rate`:
  - no entry or no rate → `unknown`;
  - `does-not-apply` → `not-applicable`;
  - `applies` + rate 0 → `explicit-zero`;
  - `applies` + non-zero rate → `confirmed-rate`.
- **OBSERVATION:** Unknown is no longer converted to zero. When either VAT or WHT is unknown on the enforced path, the proposal asks one combined tax question and the derivation returns an error instead of a payload.
- **OBSERVATION:** Explicit zero (`VAT 0%`) and non-applicability (`no VAT`) remain distinct.
- **UNKNOWN:** whether asking a combined VAT/WHT question is the preferred product UX; it is one focused question but covers two tax types.

### 9.5 Calculation-interface finding and stop point

- Signatures: `computeAuthoritativeTotals(items, options)` → `calculateDocument(DocumentInput)` (`bolu-operations.ts:1752-1777`; `Calculations.ts:141`); `computeDocument(raw)` (`Calculations.ts:767`).
- `DocumentInput` requires numeric `globalVatPercent`, `whtValue`, `whtType`, and `discountValue` (`Calculations.ts:77-87`). There is no unknown representation.
- **Stop point reached for the numeric interface.** The chosen approach: while tax is unknown, the live proposal stays pending, the derivation returns an error, and the calculation interface is **not** called with a zero or other placeholder. The tax tests assert that no derivation payload is produced.
- **PROPOSAL (not implemented):** an explicit `unknown` calculation-input state would require an interface change and separate approval.

### 9.6 Preview component and render verification

- Live path: `BoluChatWorkspace` → `assistant-chat-thread.tsx:365-368` → `ProposalCardView` in `assistant-chat-parts.tsx`; the panel variant is `assistant-chat-panel.tsx`.
- **OBSERVATION:** the disclosure was added to both financial-breakdown renderings.
- **OBSERVATION:** the render test ran via `renderToStaticMarkup(createElement(ProposalCardView, ...))` for a user-supplied timing and a defaulted timing. Both expected wordings were asserted. It was not a browser run.

### 9.7 Tests added

Added to `bolu-stage2-tax-discount.test.ts` (18 tests total in the file):

| Test | Before the change |
|------|-------------------|
| Tax states stay distinct | Not executed pre-change; the helper did not exist |
| Model-invented exemption cannot become authoritative | Not executed pre-change; unknown was converted to zero |
| Irrelevant tax produces no question | Passes (question is engine-level) |
| Preview discloses user-supplied timing | Would fail: the wording was not rendered |
| Preview labels defaulted timing | Would fail: the wording was not rendered |

These were not run against the pre-change tree. The pre-change failure is established from source, not execution.

### 9.8 Existing assertions and inputs changed

- **Prior change (already in the tree):** `bolu-stage2-gap-closure.test.ts` Gap B Test 3 input changed from `Repair work. Everything ₦35k including VAT.` to `Repair work. Everything ₦35k including VAT at 7.5%.` The assertion is unchanged; the rate is now explicit because an unknown VAT rate is a material question.
- **This task:** no existing assertion was modified. One new test input was completed: `Cement 100k. VAT 7.5%.` became `Cement 100k. VAT 7.5%. No WHT.` because unknown WHT now blocks derivation.

### 9.9 Rollback record

Intended and actual modified files:

| File | Reason |
|------|--------|
| `src/lib/ai-assistant/bolu-commercial-state.ts` | Tax-state helper, discount disclosure text, materiality threshold, combined tax question. |
| `src/lib/ai-assistant/bolu-commercial-derivation.ts` | Tax state ownership; unknown blocks instead of becoming zero. |
| `src/lib/ai-assistant/bolu-proposal-engine.ts` | Asks the tax question and passes pre-discount payable to timing assessment. |
| `src/components/ai-assistant/chat/assistant-chat-parts.tsx` | Renders discount-timing disclosure in the proposal card. |
| `src/components/ai-assistant/chat/assistant-chat-panel.tsx` | Renders the same disclosure in the panel. |
| `src/tests/ai-assistant/bolu-stage2-tax-discount.test.ts` | New tax-state and preview render tests. |
| `docs/reports/bolu-conversation-quality/2026-12-06-bolu-stage2-closure-tax-discount-runtime-audit.md` | This section. |

### 9.10 Verification

- `bun run audit:load` → completed with pre-existing warnings (63 oversized files, 8 broad selects, 1 component fetch, 4 heavy limits).
- `bun run typecheck` → **PASS**.
- 15 targeted Bolu files → **285 passed, 0 failed**.
- Prompt/context tests → **24 passed, 0 failed**.

### 9.11 Remaining limitations

- The pre-change regression baseline remains unavailable; it is not resolved by this task.
- The legacy `bolu-runtime` remains unenforced if a future live consumer uses it (not reachable today).
- Tax phrasing is heuristic; fixed-amount WHT is not parsed.
- The materiality threshold is pending user confirmation.
- The preview disclosure is render-tested, not visually/browser verified.
- The calculation interface still cannot represent unknown; pending-state blocking is the chosen mitigation.

### 9.12 Stage 2 eligibility

**Not eligible for Completed status.** The two targeted corrections are implemented and their tests pass, but the pre-change baseline limitation remains and no approved alternative verification method exists. Stage 2 remains **Partially completed**.

---

## 10. Combined Stages 2, 3 and 4 closure (2026-12-06)

### 10.1 Repository state

- `HEAD`: `a67aa8c1` - unchanged.
- Uncommitted set: the files named in this report plus the broader pre-existing work. No material unexplained difference; no Git state altered.

### 10.2 Inspection findings

- **VAT default (OBSERVATION):** `7.5` is the current standard rate, read at `bolu-operations.ts:1786` (`computeAuthoritativeTotals`), `1833` (`buildInvoiceCreateProposal`), `bolu-document-service.ts:621,902`, and displayed at `assistant-chat-parts.tsx:1599` and `assistant-chat-panel.tsx:130`.
- **WHT default (OBSERVATION):** `whtValue ?? 0`; absence means no WHT.
- **Unknown-tax blocks (removed):** `bolu-proposal-engine.ts` asked a VAT/WHT question; `bolu-commercial-derivation.ts` returned errors for unknown tax. Both removed.
- **Discount timing (OBSERVATION):** `reconcileBoluDiscountTiming` now uses `DISCOUNT_TIMING_MATERIALITY_NAIRA_FLOOR = 1000` and `DISCOUNT_TIMING_MATERIALITY_RATE = 0.01`; disclosure text is rendered by `ProposalCardView` and the panel.

### 10.3 Part 0 - Stage 2 closure

- **DECISION:** VAT defaults to 7.5; "no VAT" records `does-not-apply`; WHT is 0 unless the user supplies a rate; model tax values are ignored and, when different, reported as derivation warnings; no unknown-tax question or block remains.
- **DECISION (pending confirmation):** the materiality threshold is ₦1,000 or 1% of pre-discount payable, whichever is greater.
- **OBSERVATION:** preview render tests assert the default VAT label (`VAT (7.5%) - standard rate`), a user rate (`VAT (5%) - your rate`), and the two discount-timing wordings.

### 10.4 Part A - Task ownership

- **OBSERVATION:** `classifyCreateTask` returns `new` for a different customer or an explicit "new/another invoice", `merge` for the same customer, and `ambiguous` (with one question) for a partial customer match. `taskOwnershipAmbiguous` blocks Gate 1.
- **OBSERVATION:** `suspendBoluProposal` / `resumeBoluProposal` preserve Gate 1 only when the resumed version/hash still match; otherwise the approval is cleared.
- **UNKNOWN:** no UI wiring for suspension/resumption was added; the functions are tested at the task-state level.

### 10.5 Part B - Persistence and concurrency

- **OBSERVATION:** failed assistant/proposal persistence now sets a user-visible error (`bolu-generation.ts`) instead of only logging.
- **PROPOSAL / STOP POINT (F-06):** durable one-time application of a modification across concurrent serverless instances needs a database-level operation record or a version predicate in the modification RPC. The existing durable marker is a read-before-write in `custom_fields`. Proposed minimal change: a per-operation record (or unique index) for modification operation ids, or an `updated_at` compare-and-set inside the RPC. **Not applied - requires schema/RPC approval.**
- **PROPOSAL (F-07):** version predicates on every proposal-row update (reject, cancel, reopen, recommendation, draft update). Gate 1 and Gate 2 updates already carry an `updated_at` predicate; the others do not. Not implemented in this pass.
- **UNKNOWN:** save-status reconciliation by `operation_id` on reload is not implemented.

### 10.6 Stop points reached

1. **F-06 concurrency** - durable modification idempotency requires a schema/RPC change (reported above, not applied).
2. **F-07** - full version predicates and reload reconciliation were not completed in this pass.

### 10.7 Existing assertions changed

Under the new VAT-default decision, the following tests in `bolu-stage2-tax-discount.test.ts` changed:

- "a model-invented VAT rate is rejected..." → "a model-invented VAT rate is ignored in favour of the default"; old expectation `derived.ok === false`; new expectation `derived.ok === true`, VAT 7.5, ignored-value warning.
- "a model-invented WHT value is rejected" → "a model-invented WHT value is ignored"; old `derived.ok === false`; new `derived.ok === true`, WHT 0, ignored-value warning.
- "VAT applicability without a rate produces one focused question" → "...uses the standard default"; old expected `readyForProposal === false` and a VAT-rate question; new expects rate 7.5 and no tax question.
- "changing the tax instruction invalidates the affected clarification" → "updates the stored tax state"; old expected an initial false readiness; new starts ready and asserts the final not-applicable state.
- "a model-invented exemption cannot become authoritative" → "...is ignored in favour of the VAT default"; old `derived.ok === false`; new `derived.ok === true`, VAT 7.5.

Prior changes still valid: Gap B Test 3 input `...including VAT at 7.5%` remains valid; `Cement 100k. VAT 7.5%. No WHT.` remains valid.

### 10.8 Rollback record

| Part | File | Reason |
|------|------|--------|
| 0 | `bolu-commercial-state.ts` | VAT default handling, materiality constants, tax/VAT description helpers. |
| 0 | `bolu-commercial-derivation.ts` | Default/model tax ownership. |
| 0 | `bolu-proposal-engine.ts` | Unknown-tax block removed; task classification. |
| 0 | `assistant-chat-parts.tsx`, `assistant-chat-panel.tsx` | VAT ownership and discount disclosure rendering. |
| A | `bolu-task-ownership.ts` **(new)** | New/merge/ambiguous classification and suspend/resume validity. |
| A | `bolu-operations.ts` | `suspended` status, task-ambiguity field and Gate 1 guard. |
| A/B | `bolu-generation.ts` | Persistence failures surfaced to the user. |
| Tests | `bolu-stage2-tax-discount.test.ts`, `bolu-stage3-task-ownership.test.ts` **(new)** | Regression coverage. |

### 10.9 Verification

- Targeted Bolu suite (16 files) → **294 passed, 0 failed**.
- Prompt/context tests → **24 passed, 0 failed**.
- `bun run audit:load` → completed with pre-existing warnings (64 oversized files, 8 broad selects, 1 component fetch, 4 heavy limits).
- `bun run typecheck` → **PASS**.

### 10.10 Remaining limitations

- Pre-change baseline remains unavailable (HEAD predates the uncommitted work); no test-first claim is made.
- Materiality threshold is pending user confirmation.
- Part B is incomplete: modification concurrency and full proposal-row versioning need approval and further work.
- Legacy `bolu-runtime` remains unenforced; preserved per scope.
- No browser, end-to-end, deployment or production verification.

### 10.11 Stage eligibility

Stage 2 is not eligible for Completed status while the materiality threshold is unconfirmed and the pre-change baseline limitation is unresolved. Stage 3/4 are not complete because Part B has open stop points. Overall status for the combined task: **Partially completed**.

---

## 11. Stage 4 Part B completion (2026-12-06)

### 11.1 Repository state

- **DECISION:** `bda3d7ba` is the approved baseline.
- **OBSERVATION:** `git log --oneline a67aa8c1..HEAD` includes `c1338512 ✨ feat(bolu): bind stage 1-2 commercial approvals` plus unrelated docs/design-lab commits. The Bolu files named in this report are present in the commit and working tree.
- No Git state was altered.

### 11.2 Current behaviour found by inspection

- **F-06 (modification idempotency):** `bolu-document-service.ts` guards with the in-memory `executedOperationIds` Set (`71-74`), the `last_operation_id`/`applied_operation_ids` read from `custom_fields` (`1360-1373`), and writes the marker with the update (`2000-2006`). `executedOperationIds` is process-local. Readers of the marker: the modification path itself; no other reader was found.
- **Create idempotency pattern:** partial unique index on `invoices.operation_id` / `quotations.operation_id` from `20261118120000_bolu_operation_idempotency.sql`.
- **Proposal-row updates:** Gate 1 and Gate 2 updates already carry an `updated_at` predicate. Reject, recommendation, cancel, reopen and draft edits did not carry a version/hash predicate before this task.
- **Save bookkeeping:** `api/bolu-save.ts:260-273` updates the proposal after persistence and only logs a failure.
- **Reload:** `useBoluThread.ts` restores the last pending/approved proposal from up to 100 message rows; it does not reconcile an already-saved document.
- **Latest migration:** `20261118130000_bolu_tenant_rpc_installer.sql`.

### 11.3 Migration - WRITTEN, NOT APPLIED

Path: `supabase/migrations/20261206000000_bolu_document_operations.sql`

```sql
CREATE TABLE IF NOT EXISTS public.bolu_document_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.entities(id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  operation_id text NOT NULL,
  operation_kind text NOT NULL CHECK (operation_kind IN ('modify')),
  proposal_id text NOT NULL,
  content_hash text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  applying_user_id uuid NOT NULL,
  CONSTRAINT bolu_document_operations_key
    UNIQUE (tenant_id, document_id, operation_id)
);

CREATE INDEX IF NOT EXISTS idx_bolu_document_operations_tenant
  ON public.bolu_document_operations (tenant_id, applied_at DESC);

ALTER TABLE public.bolu_document_operations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Tenant members can view their document operations"
  ON public.bolu_document_operations
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.entities e
      WHERE e.id = bolu_document_operations.tenant_id
        AND public.is_workspace_member(e.workspace_id, auth.uid())
    )
  );

REVOKE ALL ON public.bolu_document_operations FROM anon;
GRANT SELECT ON public.bolu_document_operations TO authenticated;
GRANT ALL ON public.bolu_document_operations TO service_role;
```

Static checks: the timestamp sorts after every existing migration; constraint/index/policy names are new; RLS is enabled and mirrors the `bolu_messages` tenant-member read pattern; no existing object is dropped, altered or re-policied; no client INSERT/UPDATE policy is granted.

### 11.4 B1 - STOPPED at the transaction boundary

- **OBSERVATION:** modification persistence runs through the tenant RPCs `save_invoice_with_items_transaction` / `save_quotation_with_items_transaction` (via `cfg.rpcName`, `bolu-document-service.ts:2023`) or direct document updates. Those RPCs do not insert into `bolu_document_operations`.
- **OBSERVATION:** inserting the record from the application before/after the RPC is not atomic; a crash could leave a record without a document change, or a document change without a record.
- **STOP POINT:** the minimal change would be to add an operation-record insert (or a parameter carrying the operation id, proposal id, content hash and user id) inside both tenant RPCs. That is an RPC contract change beyond the approved migration table, so it was **not applied**.
- `executedOperationIds` remains in place. It is a cache, not the durable guarantee.

### 11.5 B2 - partial

- **OBSERVATION:** `updateProposalRow` now updates by row id plus `proposal_payload->>contentHash` and treats a zero-row result as stale: it sets a user-visible error and reloads the thread. It is used for reject, recommendation decisions, Gate 2 cancellation, reopening review, and draft edits.
- Gate 1 and Gate 2 transitions retain their Stage 1 `updated_at` predicate.
- **UNKNOWN:** the post-save `persisted` update still lacks a version/hash predicate; it is covered only indirectly by idempotent document replay.
- **UNKNOWN:** no database was available, so the PostgREST JSON-path predicate and zero-row behaviour were not executed. Typecheck passes; behaviour is source-only.

### 11.6 B3 - not completed

- Reload reconciliation by `operation_id` was **not implemented** in this pass. The post-save status update still only logs a failure (`api/bolu-save.ts:260-273`).
- No superseded-proposal reconciliation beyond the existing `metadata.superseded` filter was added.

### 11.7 Stage 3 wiring

- **OBSERVATION:** no suspend/resume control exists in the chat UI. Nothing was added, per instruction. `suspendBoluProposal` / `resumeBoluProposal` remain functions with tests only.

### 11.8 Tests

- No new B1/B2/B3 tests were added in this pass.
- Existing targeted Bolu suite (16 files): **294 passed, 0 failed**.
- Prompt/context: **24 passed, 0 failed**.
- B1 live concurrency: **UNKNOWN** (migration not applied, no database).
- B2 stale-write behaviour: **UNKNOWN at runtime**; source-only and typechecked.
- Pre-change baseline for Stage 2 remains unavailable.

### 11.9 Stop points reached

1. Modification RPC contract change (B1) - reported, not applied.
2. B3 and the remaining B2 persisted-status predicate are outstanding, not stopped by an external blocker.

### 11.10 Existing assertions changed

None in this task. The five approved Stage 2 tax expectation changes remain as previously reported.

### 11.11 Rollback record

| Part | File | Reason |
|------|------|--------|
| B1 | `supabase/migrations/20261206000000_bolu_document_operations.sql` **(new)** | Durable operation record; written only. |
| B2 | `src/lib/ai-assistant/hooks/useBoluThread.ts` | Content-hash predicates and stale-write reload for proposal updates. |
| Report | this file | Part B completion record. |

### 11.12 Verification

- `bun run audit:load` -> completed with pre-existing warnings (64 oversized files, 8 broad selects, 1 component fetch, 4 heavy limits).
- `bun run typecheck` -> **PASS**.
- Targeted Bolu tests -> **294 passed, 0 failed**; prompt/context -> **24 passed, 0 failed**.

### 11.13 Remaining limitations

- The migration is unapplied and B1's transactional insert is unapproved/unimplemented.
- B3 reconciliation and the post-save version predicate are incomplete.
- Live concurrency and the JSON-path predicate are unverified without a database.
- The Stage 2 pre-change baseline remains unavailable.
- The legacy `bolu-runtime` remains unenforced and unmerged, as scoped.
- No browser, end-to-end, deployment or production verification.

### 11.14 Part B status

**Partially completed.** The migration is written and statically verified; B2 is partial; B1 application is stopped at the RPC contract; B3 is outstanding.

---

## 12. Read-only RPC definition check (2026-12-06)

### 12.1 Repository state

- `HEAD`: `bda3d7ba6421344aa5ae8797e7e503e09196802d`.
- `git status --short`: pre-existing modified reports/docs, Bolu source/test files, and untracked harness files; nothing was changed by this check.
- `supabase/migrations/20261206000000_bolu_document_operations.sql`: present, not edited.

### 12.2 Migration files defining the save RPCs (in order)

`save_invoice_with_items_transaction` and `save_quotation_with_items_transaction` are defined or regenerated in:

1. `20260809070000_invoice_composite_transactions.sql`
2. `20260814000000_fix_invoice_item_discount_null.sql`
3. `20260827000000_tenant_rpc_provisioning.sql`
4. `20260902120000_provisioning_engine_repair.sql`
5. `20261005150000_tenant_rpc_cps_lineage_metadata.sql`
6. `20261005160000_tenant_rpc_cps_downstream_feedback.sql`
7. `20261006120000_tenant_rpc_cps_quotation_transaction.sql`
8. `20261006130000_invoice_rpc_overload_hotfix.sql`
9. `20261106230000_tenant_rpc_purchase_order_transaction.sql` (regenerates the installer)
10. **`20261118130000_bolu_tenant_rpc_installer.sql` - LATEST EFFECTIVE**

The latest effective definitions are inside the installer: invoice at line 42, quotation at line 2106.

### 12.3 Tenant installer mechanism and schema discovery

- Mechanism: `public._prov_install_tenant_rpcs(p_schema_name text)` (`20261118130000_bolu_tenant_rpc_installer.sql:20`). It builds each function body as a string, substitutes `__SCHEMA__` / `__SCHEMA_TEXT__`, and executes it.
- Discovery in the same migration (`2822-2849`): schemas are derived from `public.entities`, never from arbitrary `pg_namespace`:
  ```sql
  SELECT DISTINCT public._prov_get_schema_name(e.id) AS schemaname
  FROM public.entities e
  ORDER BY schemaname
  ```
  (with an entity status column in the first loop at 2822-2828).

### 12.4 Tenant schema count

- Repository-derived: the count is data-dependent; it is the number of distinct `public._prov_get_schema_name(e.id)` values in `public.entities`.
- Production count: **not retrieved** (see 12.5).

### 12.5 Production read-only check

- `supabase/database-workflow.md` documents `supabase db shell` with `SELECT` queries.
- The installed CLI is `2.120.0`; `supabase db shell` returned `UnknownSubcommand "shell" for "supabase db"`. The documented read-only method is therefore unavailable in this environment.
- No alternative command was invented. Production definitions across tenant schemas were **not** inspected.
- `supabase/.temp/project-ref` reads `xqlpekpkbszpdgtuwybh`; no other project was referenced.

### 12.6 Diff analysis

- Approximate body sizes in the latest installer: invoice ≈2,064 lines; quotation ≈797 lines.
- Whether tenant definitions are identical in production: **UNKNOWN**. The installer is the single repository template, but actual hosted definitions were not read.
- Conclusion: one reviewed migration is realistic only if it regenerates the installer (`_prov_install_tenant_rpcs`) and re-runs it for the `public.entities`-derived schemas. A standalone `CREATE OR REPLACE` for one schema is not sufficient. Production application needs a separate approved plan and a working read-only inspection method.

### 12.7 Status

**Completed** for the repository investigation; the production read-only check is **unavailable** because the documented CLI command does not exist in the installed version.
