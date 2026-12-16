# Bolu clerk behaviour fix: false commercial mismatch and permission question

Date: 2026-12-09 (report written against working tree at HEAD `508bc60a8759224777744f9a7728f6075c58dc04`)
Scope: behaviour fix in Bolu interpretation. No deploy, no commit, no database writes, no `bun run build`.
Gate 1, Gate 2, approval tokens, save logic and the provider pool were not changed.

## 1. Reproduction and root cause

### 1.1 Evidence source

The exported conversation JSON was not on this machine, so the thread was read from the production database with the Supabase CLI (`supabase db query --remote --read-only`), which is linked to `xqlpekpkbszpdgtuwybh`.

- Conversation: `0d8e8359-66fc-4e7f-9655-3c8c94185244`, title "I have a business task I need help thinking", tenant `eca34515-0b30-482c-b12e-3963df164322`, 20 messages, 2026-12-09 14:49 to 15:20 UTC.
- The Century Mining message is `dd0a0388-3c39-43c3-8d37-e547a7cc0fe4` (4406 chars, user, 14:50:16).
- The proposal it produced is `c43ba3d5-6e7e-440a-b19b-7086bc787450` (assistant, 15:20:20), `status: pending_approval`, `payload.items: []`, `computedTotals.total: 0`, `readyForProposal: false`, and a `commercialDiscrepancy` question repeating the "not represented in the approved commercial state" sentence once per amount for ₦37,000, ₦1,750,000, ₦3,100,000, ₦150,000, ₦125,000, ₦100,000 and ₦190,000.

**The message is not a dash-separated list.** It is a pasted markdown quotation (Sun & Shield Power Solutions, ref SSPS/CMC/RFQ-2026-1208) whose schedule of prices is an 8-column pipe table: `| SL | Material Description | Brand / Technical Specification | Lead Time | Qty | UOM | Unit Price (₦) | Total (₦) |`, seven data rows, followed by a financial-summary table (sub-total 5,352,000, 2% discount, 7.5% VAT, grand total 5,638,332). The earlier fixture in this report (a seven-line cable list) was a reconstruction and did not match; the test fixture is now the real table.

### 1.2 Why seven amounts were reported "not represented in the approved commercial state"

The check lives in `src/lib/ai-assistant/bolu-commercial-derivation.ts`, `deriveCommercialDocumentPayload`. At HEAD the only accepted amounts were those on billable lines already in the commercial state:

- HEAD line 78: `const stateAmounts = lines.map(billableLineAmount).filter((amount) => amount > 0)`
- HEAD line 81: `if (!stateAmounts.some((amount) => sameAmount(amount, entry.amount))) {`
- HEAD line 83: `` `The ${entry.home} amount ₦${entry.amount.toLocaleString('en-US')} is not represented in the approved commercial state.` ``
- HEAD line 92: the same sentence for the discount.

The condition is therefore: a model-supplied financial value is rejected when it does not equal any amount on an existing billable line of the commercial state.

The state held no billable lines because the parser only understood dash-, pipe-, semicolon- or tab-separated single lines (`parseColumnarCommercialLine`), and a markdown table row is not that shape. Measured on the real message: `parseCommercialList` returned `status: empty`, 46 descriptions and 0 amounts; `interpretBoluCommercialTurn` produced `billableLines: 0`, one `amountRole` question and `readyForProposal: false`. With no lines in the state, every one of the seven model amounts failed the comparison, and the error was emitted once per amount. That is the false mismatch: the amounts were in the user's own pasted table, but the state never held them.

The same conversation also shows the permission loop: assistant `b6e9ef89` asks for confirmation and extra details, the user replies "Isn't it obvious", assistant `53042c10` answers "Please confirm that you want to create this quotation", and the user has to type "Create I've given my consent" before the proposal appears. An earlier turn in the same thread (`8c20e915`) shows a `modify-document` reply that failed with "A valid document reference is required."

### 1.3 Where "Please confirm that you want to create this quotation" came from

It was **not a literal string in the repository at HEAD**; a scan of every `.ts/.tsx/.js/.jsx` file at HEAD found no occurrence. It was model-generated prose, produced because the prompt allowed a permission question before proposing. It is now handled in two places:

- `src/lib/ai-assistant/bolu-prompt.ts` line 101 forbids the permission question and requires the Gate 1 envelope in the same reply; line 102 says a short affirmative is handled by the proposal card; line 103 limits questions to genuinely missing financial facts.
- `src/lib/ai-assistant/bolu-generation.ts` line 343 calls `boluApprovalQuestionIn(finalText)` and drops a reply that is only a permission question.

## 2. Fixes

### 2.1 False commercial mismatch

- `src/lib/ai-assistant/bolu-commercial-language.ts`: added `parseColumnarCommercialLine`, `parseCommercialList` and `standardizeDescription` so a multi-line list (description, quantity, unit price, amount) becomes billable lines. Added `parseMarkdownCommercialTable` for the pasted quotation-table shape: it reads the header to locate the description, quantity, unit-price and total columns, accepts a row only when quantity x unit price equals the total, and records rejected rows instead of guessing. `parseCommercialRows` returns table rows and columnar lines in line order; `parseCommercialList` surfaces table rows as priced entries and skips header and separator rows.
- `src/lib/ai-assistant/bolu-commercial-state.ts`: added `extractSuppliedAmounts` (line 133), `hasBoluDocumentRequest` (144), `isBoluProposalConsent` (182), `boluApprovalQuestionIn` (211) and `formatBoluCommercialMismatch` (1008). `interpretBoluCommercialTurn` now reads rows through `parseCommercialRows`, so a pasted table populates billable lines. When a table is detected but no row adds up, it raises one `lineTotal` question naming that row and writes no line, rather than letting the generic single-amount path turn the raw table text into a line.
- `src/lib/ai-assistant/bolu-commercial-derivation.ts`: `deriveCommercialDocumentPayload` (line 73) takes an optional `suppliedAmounts` (line 82) with provenance `supplied` or `clarified`. An amount is accepted when it appears in the user's messages for this task; only amounts absent from those messages block, and the first blocking error names the single amount (line 100). Invented amounts still block.
- `src/lib/ai-assistant/bolu-proposal-engine.ts`: `interpretBoluProposal` accepts `priorUserTexts` (line 113) so earlier user turns of the same task stay in the state.
- `src/lib/ai-assistant/bolu-generation.ts`: collects `priorUserTexts` from history (lines 321 to 334) and passes them into `interpretBoluProposal`.

### 2.2 Permission question removed

- `src/lib/ai-assistant/bolu-prompt.ts`: lines 101 to 103 (see 1.3).
- `src/lib/ai-assistant/bolu-runtime.ts`: `submit()` intercepts a consent phrase when `activeProposal.status === 'pending_approval'` and calls `approvePendingProposal` (lines 113 to 121), which routes through the existing Gate 1 reducer action. It never saves; Gate 2 stays explicit. The consent check now runs **before** the `status !== 'idle'` guard, because a pending proposal holds the runtime in `awaiting_approval` and the old ordering made the branch unreachable. This runtime is not on the live chat path; see section 6.
- `src/lib/ai-assistant/bolu-capabilities.ts`: `matchBoluIntent` (line 24) write-verb guard now includes `draft`, `prepare`, `write`, `issue`, `generate`, `raise` and `produce` (line 31). Without them, "Prepare a quotation for Century Mining" matched `search-quotations` (line 51) and the provider was never called, so no proposal was ever produced.
- `src/lib/ai-assistant/bolu-operations.ts`: `clarificationForClientResolution` (line 2050) no longer attaches a clarification for a `not_found` client. A named customer missing from the directory is not a missing financial fact; the Gate 1 client picker links or creates the record. The `ambiguous` branch is unchanged.

## 3. Tests

New file `src/tests/ai-assistant/bolu-clerk-behaviour-fix.test.ts`: **15 tests, all passing** (run 2026-12-15).

- columnar line parse; seven-amount list populates seven billable lines; Century Mining message produces a proposal with seven lines and no mismatch text; one invented amount blocks with a single sentence; several invented amounts collapse to one sentence; derivation accepts supplied amounts with provenance `supplied` and blocks others; create/prepare request goes straight to a proposal with no confirmation question; prompt forbids permission questions; approval-question detection; consent detection; "Yes, go ahead" after a proposal acts on the pending proposal; a permission-only model reply is never shown; the real pasted markdown quotation table populates seven billable lines; that table produces a proposal with seven lines and no mismatch text; a table row whose total disagrees with quantity x unit price is not accepted.

Re-run against the real production message (`dd0a0388`, 4406 chars): `interpretBoluCommercialTurn` now returns `billableLines: 7`, `suppliedAmounts: 17`, `questions: []`, `readyForProposal: true`, and `interpretBoluProposal` returns a `pending_approval` proposal with 7 items, no `commercialDiscrepancy` question and no clarification. Before the change the same input returned `billableLines: 0` and `readyForProposal: false`.

Changed assertion (one, in an existing test) — **pending operator acceptance**:

- `src/tests/ai-assistant/bolu-business-context-parity.test.js`, test "unresolved client outcomes keep the proposal and offer a way forward".
  - Old: `assert.equal(notFound.clarification.questions[0].allowFreeText, true)`
  - New: `assert.equal(notFound.clarification, undefined)`, plus `assert.equal(notFound.clientResolution.status, 'not_found')` and `assert.equal(notFound.status, 'pending_approval')`.
  - Reason: the old assertion pinned the over-asking behaviour (a clarification card for a customer the user had already named). The proposal still stays `pending_approval` with its items and its `not_found` resolution for the picker.
  - Status: this assertion change is **pending operator acceptance**. It has not been accepted or reverted.

Commands and counts:

- `node --experimental-loader ./src/tests/resolve-alias.js --test src/tests/ai-assistant/bolu-clerk-behaviour-fix.test.ts` -> 15 tests, 15 pass, 0 fail.
- `bun test` on `bolu-commercial-and-gate-lifecycle.test.js`, `bolu-business-context-parity.test.js`, `bolu-capabilities.test.js`, `bolu-stage-3b-capabilities.test.js` -> 64 pass, 0 fail.
- `node --experimental-loader ./src/tests/resolve-alias.js --test src/tests/ai-assistant/*.test.ts` -> 330 tests, 325 pass, 3 fail, 2 skipped (run before the table-parser additions).
- `bun test src/tests/ai-assistant/` -> 911 tests across 66 files, 901 pass, 8 fail.
- `bun run audit:load` -> completed, no blocking errors.
- `bun run typecheck` -> `tsc --noEmit`, exit 0, clean.

Pre-existing failures, not caused by this change:

- `bolu-operational-remediation.test.ts` expects `status: 'saving'` in `useBoluThread.ts`; that string is absent at HEAD as well as in the working tree.
- `bolu-secret-vault.test.js` and `bolu-operational-activation-corrections.test.js` fail on redacted secret fixtures (`test-value-REDACTED`, `test-key-REDACTED`), which cannot match the expected derived key or mask.
- `cloudzyro-security-hardening.test.ts` packaging tests fail on symlink and `.env` staging checks unrelated to Bolu interpretation.

## 4. Redeploy

- **Cloudzyro: yes, redeploy required.** The server imports these changed files: `api/bolu-chat.ts` imports `src/lib/ai-assistant/bolu-prompt.ts` (line 32), which imports `bolu-capabilities.ts` and `bolu-commercial-language.ts`. `server.ts` loads `api/bolu-chat` for the `bolu-chat` route (line 121). Server-reachable changed files: `bolu-prompt.ts`, `bolu-capabilities.ts`, `bolu-commercial-language.ts`. The remaining changed files (`bolu-commercial-state.ts`, `bolu-commercial-derivation.ts`, `bolu-proposal-engine.ts`, `bolu-generation.ts`, `bolu-operations.ts`, `bolu-runtime.ts`, `hooks/useBoluThread.ts`) are client-side and reach the browser through the Vercel build.
- **Vercel: yes, redeploy required.** The client bundle changed (`bolu-runtime.ts`, `bolu-generation.ts`, `bolu-operations.ts`, `bolu-proposal-engine.ts`, `bolu-commercial-state.ts`, `bolu-commercial-derivation.ts`, `bolu-commercial-language.ts`, `bolu-capabilities.ts`, `hooks/useBoluThread.ts`).

No deploy was run.

## 5. Typecheck

`bun run typecheck` -> `$ tsc --noEmit`, **exit code 0**, no error lines (run 2026-12-15 against the working tree at HEAD `508bc60a8759224777744f9a7728f6075c58dc04`).

## 6. Live consent path

Read-only trace of the chat composer, 2026-12-15. No behaviour was changed for this section.

### 6.1 Composer to hook

- `src/components/ai-assistant/chat/BoluChatWorkspace.tsx`: `handleSubmit` (line 603) calls `handleSend(inputDraft)` (line 605); `handleSend` (line 578) trims the text and calls `submitMessage(clean, { onAccepted })` (line 595).
- `submitMessage` comes from `useBoluThread` (destructured at line 328; hook defined in `src/lib/ai-assistant/hooks/useBoluThread.ts` line 116). `submitMessage` (line 536) wraps `submitMessageCore` (line 346).

### 6.2 Does a "yes" reach `bolu-runtime.ts`? No

- `useBoluThread` never calls `bolu-runtime.ts`. It calls `runGeneration` (line 305), which calls `runBoluGeneration` from `bolu-generation.ts` (line 316), which calls the provider through `sendBoluProviderRequest` (`bolu-generation.ts` line 284).
- `bolu-runtime.ts` is instantiated in `src/components/ai-assistant/BoluAssistantProvider.tsx` (lines 4 and 29) and its `submit` is only called from `AssistantSheet.tsx` (line 45). A search of `src` for `AssistantSheet` returns only its own definition and props type, so that sheet is not mounted in the app; the runtime instance exists in the provider but never receives composer input.
- Therefore the live chat path is `BoluChatWorkspace` -> `useBoluThread` -> `bolu-generation` -> `api/bolu-chat`. `bolu-runtime.ts` is not on it.

### 6.3 Where the live consent reply is intercepted

- It is intercepted in `src/lib/ai-assistant/hooks/useBoluThread.ts`, lines 467 to 474, after the user message is persisted. Exact condition:

  `activeProposal && activeProposal.status === 'pending_approval' && isBoluProposalConsent(clean)`

- When true, the hook calls `approveGate1Ref.current(activeProposal.opId)` and returns `{ ok: approved, userMessagePersisted: true }`. `approveGate1Ref` is assigned `approveGate1` at line 771; `approveGate1` (line 664) posts to `/api/bolu-approve` (line 717) with the proposal message id, tenant id and entity id, stores the returned Gate 1 token and sets the proposal to approved. That is the same path as the Approve button. It never saves; Gate 2 stays a separate button.
- Because the branch returns before `runGeneration` (line 519), no provider turn is issued for a consent reply.
- `isBoluProposalConsent` (`bolu-commercial-state.ts` line 182) matches "yes", "go ahead" and "I've given my consent" (apostrophes normalised at line 185; phrases at lines 151 to 165). It rejects text over 80 characters or 8 words, any digit or currency symbol, and any negation or change word ("no", "not", "change", "wait", "cancel", ...). I checked the three phrases against the function in the test suite (test "Consent phrases are recognised and new instructions are not consent", line 330), not by calling it here.
- `bolu-generation.ts` contains no consent check (a search for `isBoluProposalConsent` in that file returns nothing). Its only related filter is the permission-question filter at line 343.
- A pending proposal is restored on thread reload by `fetchMessages` (lines 172 to 183), which sets `activeProposal` when the last proposal message is `pending_approval`, so the branch still has a proposal to act on after a reload.

### 6.4 Can a live "yes" still produce a fresh confirmation question? No

- For a consent reply: the hook returns at line 473 before any provider call, so no model text is generated at all.
- For any other reply that does reach the provider: `bolu-prompt.ts` line 101 forbids asking the user to confirm creation and requires the Gate 1 envelope in the same reply; line 102 says a short affirmative is handled by the proposal card; line 103 limits questions to genuinely missing financial facts. `bolu-generation.ts` line 343 calls `boluApprovalQuestionIn(finalText)` and, when the reply has no operation envelope, removes the permission sentence and replaces a reply that was only that question (lines 344 to 351). `boluApprovalQuestionIn` (`bolu-commercial-state.ts` line 211) ignores sentences that mention a price, rate, VAT, WHT, discount, total, amount or quantity, so a genuine financial question is left alone.

### 6.5 Gap verdict

No gap found on the live path: the consent reply is intercepted in `useBoluThread.ts` lines 467 to 474 and routed to the existing Gate 1 approval. **No PROPOSAL fix is needed.** The branch is present in the working tree; whether it also exists at HEAD was not checked, because the task limited git use to `git rev-parse HEAD` and `git status --short`.
