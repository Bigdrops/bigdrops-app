# Bolu Decision Card Verification

Date: 2026-12-16
HEAD: `508bc60a8759224777744f9a7728f6075c58dc04`
Scope: Verification only. No application code was changed. No commit, push, deploy, database writes, or `bun run build`.

## 1. Typecheck

Command sequence:

```bash
bun run audit:load
bun run typecheck
```

Results:

- `bun run audit:load` exit code: `0`. It reported existing audit warnings and query flags outside this scope.
- `bun run typecheck` (`tsc --noEmit`) exit code: `0`.
- Error lines: none.
- No `bun run build` was run.

## 2. Targeted Bolu Chat Tests

Command:

```bash
bun test \
  src/tests/ai-assistant/bolu-decision-card.test.ts \
  src/tests/ai-assistant/bolu-commercial-approval-lifecycle.test.ts \
  src/tests/ai-assistant/bolu-commercial-and-gate-lifecycle.test.js \
  src/tests/ai-assistant/bolu-clerk-behaviour-fix.test.ts \
  src/tests/ai-assistant/bolu-business-context-parity.test.js
```

Result: **72 pass, 0 fail** across 5 files. Test exit code: `0`.

Per-file pass counts:

- `bolu-decision-card.test.ts`: 5 pass
- `bolu-commercial-approval-lifecycle.test.ts`: 22 pass
- `bolu-commercial-and-gate-lifecycle.test.js`: 19 pass
- `bolu-clerk-behaviour-fix.test.ts`: 15 pass
- `bolu-business-context-parity.test.js`: 11 pass

## 3. U+2013 and U+2014 Scan

Scan command: `rg -n '[–—]' src/components/ai-assistant/chat src/lib/ai-assistant` (133 matching lines in total; most are comments).

### 3.1 String literals in `src/components/ai-assistant/chat/`

- No U+2013 or U+2014 occurrences inside string literals.
- Remaining matches are comments, plus one regex literal at `assistant-chat-thread.tsx:63`:
  `cleaned = cleaned.replace(/—/g, ' - ').replace(/–/g, '-')`
  This is a cleanup regex, not a user-visible string literal.

### 3.2 String literals in `src/lib/ai-assistant/`

U+2014 (em dash) occurs in these string/template literals:

- `src/lib/ai-assistant/bolu-formatting.ts:124` - template literal: `` `• ${label}${detail ? ` — ${detail}` : ''}` ``
- `src/lib/ai-assistant/bolu-operations.ts:1393` - template literal validation message: `Provide a value for "${field}" — the change is incomplete without one. Use null to clear it.`
- `src/lib/ai-assistant/bolu-operations.ts:1558` - string literal validation message: `'Change items and groups in one request only within the same scope — I cannot apply both at once.'`
- `src/lib/ai-assistant/bolu-operations.ts:1574` - template literal validation message: `` `Duplicate extra charge label "${charge.label}" — labels must be unique in the resulting list.` ``
- `src/lib/ai-assistant/bolu-presentation.ts:439` - template literal row text containing `` ` — ${resolution.signatory.role}` ``

No U+2013 (en dash) occurs inside string literals in `src/lib/ai-assistant/`.

Regex literals that reference U+2013 or U+2014 (not string literals):

- `src/lib/ai-assistant/bolu-commercial-language.ts:61, 172, 210, 214` (U+2013)
- `src/lib/ai-assistant/bolu-generation.ts:295, 316` (U+2014 and U+2013)
- `src/lib/ai-assistant/bolu-proposal-engine.ts:130, 195` (U+2014 and U+2013)
- `src/lib/ai-assistant/bolu-titles.ts:50` (`[—–]`)

All other 100+ matches in `src/lib/ai-assistant/` are comments.

## 4. Proposal Card Rendering

`ProposalCardView` in `src/components/ai-assistant/chat/assistant-chat-parts.tsx` has no rendering of:

- clarification (`proposal.clarification` / `ProposalClarificationCard`)
- fixed suggestions (`proposal.suggestions`)
- wording recommendations (`commercialRecommendations` / `ProposalRecommendations`)

Verified by reading `ProposalCardView` (lines 1473-1993) and the diff removing the three JSX blocks. `InvoicePanel` in `assistant-chat-panel.tsx` also no longer renders `ProposalClarificationCard`.

Residual code is still present but unused in rendering:

- `ProposalClarificationCard` is still exported at `assistant-chat-parts.tsx:1297-1388` (no current importers).
- `ProposalRecommendations` is still defined at `assistant-chat-parts.tsx:1402-1470` (unused).
- `ProposalCardView` still accepts `onAnswerClarification` (lines 1488, 1503) and `onDecideRecommendation` (lines 1490, 1510), and computes an unused `recommendations` value (lines 1614-1615).
- `assistant-chat-thread.tsx` still passes both props (lines 397-416). `assistant-chat-panel.tsx` still declares `onAnswerClarification` (lines 46, 62) without rendering the clarification card.

## 5. Approve, Reject, and Save Handlers Against HEAD

Compare with `git diff` and `git show HEAD:<file>`:

- `approveGate1` (`src/lib/ai-assistant/hooks/useBoluThread.ts:664`): unchanged.
- `rejectGate1` (`src/lib/ai-assistant/hooks/useBoluThread.ts:773`): unchanged.
- `confirmGate2Save` (`src/lib/ai-assistant/hooks/useBoluThread.ts:868`): unchanged.
- `handleApprove` / `handleReject` in `assistant-chat-parts.tsx:1619-1639`: unchanged.
- `handleApprove` / `handleReject` / `handleConfirm` in `assistant-chat-panel.tsx:164-200`: unchanged.
- No changes to `src/lib/ai-assistant/bolu-document-service.ts`, `src/lib/ai-assistant/bolu-reducer.ts`, `src/lib/ai-assistant/bolu-gate2-result.ts`, `api/`, or `server.ts`.

Related working-tree changes that are not in the Decision Card report and affect approval flow:

- `src/lib/ai-assistant/hooks/useBoluThread.ts:460-475` adds a branch in `submitMessageCore` that forwards a short consent reply, through `isBoluProposalConsent`, to the existing `approveGate1` handler by `approveGate1Ref`. The handler body itself is unchanged, but typed consent can now call it without the Approve button.
- `src/lib/ai-assistant/hooks/useBoluThread.ts:39, 550, 771` add the import, ref declaration, and ref assignment for that branch.
- `src/components/ai-assistant/chat/BoluChatWorkspace.tsx:186-241` changes `loadLivePool` to retry the provider status request once. This contradicts the earlier report statement that the provider pool was not changed.

## 6. Scope and Limitations

- Only this report file was written by the verification step.
- No runtime UI inspection or screenshots were taken.
- No `bun run build` was run, per repository instructions.
- Pre-existing uncommitted changes in the shared working tree (release gate, Android workflow, invoice list revert flow, and other Bolu chat files) were left untouched.
