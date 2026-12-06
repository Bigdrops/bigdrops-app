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
