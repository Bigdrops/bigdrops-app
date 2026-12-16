# Bolu: Dash Cleanup and Decision Card affectUI Verification

Date: 2026-12-16
HEAD: `508bc60a8759224777744f9a7728f6075c58dc04`
Scope: Client UI and user-visible strings only. No commit, push, deploy, database writes, or `bun run build`.
Gate 1, Gate 2, approval tokens, save logic, provider pool logic, and typed consent behavior were not changed.

## 1. affectUI Checklist

| Item | Status | Evidence |
| :--- | :--- | :--- |
| Status line above the card when more than one item is pending | Different before fix; present now | Was inside the card header. Moved above the card at `DecisionCard.tsx:107-120`, shown only when `hasMultiple`. Rendering test confirms it appears only with 2 items and renders before `ac-decision-card`. |
| One item shown at a time | Present | `DecisionCard.tsx:68-69` selects `current` by `safeIndex`; only `current.prompt` and `current.options` render. Test confirms the second item prompt is absent. |
| Tappable numbered options 1, 2, 3 | Present | Option buttons at `DecisionCard.tsx:171-205` render `optIdx + 1`. Test asserts numbered option markup. |
| "Recommended" pill only when `recommended: true` | Present | `DecisionCard.tsx:199-203` renders only when `option.recommended === true`. Test asserts one pill when one option supplies it and zero for a single item without it. |
| Final "Something else..." row that opens free text | Present | `DecisionCard.tsx:212-251`, shown only when `current.allowFreeText` is true; opens the inline free-text form. Test covers both present and absent cases. |
| "1 of N" counter with previous and next controls when N > 1 | Present | `DecisionCard.tsx:134-158`, gated by `hasMultiple`, with `Previous decision` and `Next decision` labels. Test covers "1 of 2" with controls and no "1 of 1" for a single item. |
| "Later" hides the card, keeps draft `pending_approval`, and leaves the item reachable from the header | Present | `DecisionCard.tsx:160-168` calls `onLater`. `BoluChatWorkspace.tsx:910-922` hides the card while `deferredDecisionOpId` matches and calls `setDeferredDecisionOpId(activeProposal.opId)`; `BoluChatWorkspace.tsx:811-814` supplies `pendingDecisionCount` and `onReopenDecisions`; `ProposalCardView` renders `Decisions (N)` at `assistant-chat-parts.tsx:1474-1481`. No proposal status change. |
| Card sits above the composer and not inside the proposal card | Present | `BoluChatWorkspace.tsx:928-933` places `decisionCardNode` inside `composerZoneNode` before the composer and banner. The composer zone is used in all four layouts at `BoluChatWorkspace.tsx:987, 1030, 1065, 1083`. `ProposalCardView` has no clarification, suggestion, or recommendation rendering. |

### Gap fixed in Step 2

- The multi-item status line moved from inside the card header to above the card (`DecisionCard.tsx:107-120`).
- Each option now states its effect with `describeDraftChange` (`DecisionCard.tsx:34-44`), rendered on each option and on the "Something else..." row. Examples: `This changes the draft`, `This changes title`, and `This changes discount and the total`.
- The card keeps the existing warm light tokens (`--ac-surface`, `--ac-muted-surface`, `--ac-line`, `--ac-ink`, `--ac-accent`), compact spacing, and no dark theme classes.

## 2. Files Changed

- `src/components/ai-assistant/chat/DecisionCard.tsx`: moved status line above the card, added per-option change copy, kept compact light-palette layout.
- `src/components/ai-assistant/chat/assistant-chat-parts.tsx`: removed dead `ProposalClarificationCard`, `ProposalRecommendations`, `recommendations`, and the unused `onAnswerClarification` / `onDecideRecommendation` props; removed their now-unused imports.
- `src/components/ai-assistant/chat/assistant-chat-panel.tsx`: removed the unused `onAnswerClarification` prop from `InvoicePanel`.
- `src/components/ai-assistant/chat/assistant-chat-thread.tsx`: removed the unused clarification and recommendation props and their pass-through to `ProposalCardView`.
- `src/components/ai-assistant/chat/BoluChatWorkspace.tsx`: removed dead prop pass-through and the unused `decideGate1Recommendation` destructure.
- `src/lib/ai-assistant/bolu-formatting.ts`: replaced the user-visible em dash in the fact line with a colon (line 124).
- `src/lib/ai-assistant/bolu-operations.ts`: replaced user-visible em dashes in three validation strings with a colon or full stop (lines 1393, 1558, 1574).
- `src/lib/ai-assistant/bolu-presentation.ts`: replaced the user-visible em dash in the signatory row with parentheses (line 439).
- `src/tests/ai-assistant/bolu-decision-card.test.ts`: added rendering tests for options, "Something else...", "1 of N", "Later", the Recommended pill, the status line position, and proposal card exclusion of question and suggestion text.
- `src/tests/ai-assistant/bolu-commercial-approval-lifecycle.test.ts`: updated the old source assertion that required the removed wording recommendation markup so it asserts the dead components are absent.
- `docs/reports/bolu-chat/2026-12-16-dash-and-decision-card-affectui-fix.md`: this report.

## 3. Dead Code Removal

Removed:

- `ProposalClarificationCard` definition from `assistant-chat-parts.tsx`.
- `ProposalRecommendations` definition from `assistant-chat-parts.tsx`.
- Unused `recommendations` value from `ProposalCardView`.
- Unused `onAnswerClarification` and `onDecideRecommendation` props from `ProposalCardView`, `InvoicePanel`, and `AssistantThread`, plus their pass-through in `BoluChatWorkspace.tsx`.

Search confirmation: `rg "ProposalClarificationCard|ProposalRecommendations|onDecideRecommendation" src` returns only the updated negative assertions in `bolu-commercial-approval-lifecycle.test.ts`. `onAnswerClarification` remains only on `DecisionCard` and its call in `BoluChatWorkspace.tsx:918`.

## 4. Dash Scan

Command: `rg -n --no-heading '[–—]' src/components/ai-assistant/chat src/lib/ai-assistant`

### Before

- Total matching lines: 133.
- User-visible string or template literals: 5 lines.
  - `src/lib/ai-assistant/bolu-formatting.ts:124`
  - `src/lib/ai-assistant/bolu-operations.ts:1393`
  - `src/lib/ai-assistant/bolu-operations.ts:1558`
  - `src/lib/ai-assistant/bolu-operations.ts:1574`
  - `src/lib/ai-assistant/bolu-presentation.ts:439`
- Regex cleanup or parsing lines: 10.
- Comment lines: 118 (including 2 comment lines in the removed dead code).

### After

- Total matching lines: 126.
- User-visible matches: 0.
- Regex cleanup or parsing lines: 10.
  - `src/components/ai-assistant/chat/assistant-chat-thread.tsx:63`
  - `src/lib/ai-assistant/bolu-commercial-language.ts:61` (template source for `new RegExp`)
  - `src/lib/ai-assistant/bolu-commercial-language.ts:172`
  - `src/lib/ai-assistant/bolu-commercial-language.ts:210`
  - `src/lib/ai-assistant/bolu-commercial-language.ts:214`
  - `src/lib/ai-assistant/bolu-generation.ts:295`
  - `src/lib/ai-assistant/bolu-generation.ts:316`
  - `src/lib/ai-assistant/bolu-proposal-engine.ts:130`
  - `src/lib/ai-assistant/bolu-proposal-engine.ts:195`
  - `src/lib/ai-assistant/bolu-titles.ts:50`
- Comments: 116 (all remaining matches).
  - `src/components/ai-assistant/chat/assistant-chat-attachments.tsx`: 4
  - `src/components/ai-assistant/chat/assistant-chat-code-block.tsx`: 4
  - `src/components/ai-assistant/chat/assistant-chat-composer.tsx`: 5
  - `src/components/ai-assistant/chat/assistant-chat-copy-button.tsx`: 9, 41
  - `src/components/ai-assistant/chat/assistant-chat-icon-action.tsx`: 4
  - `src/components/ai-assistant/chat/assistant-chat-markdown.tsx`: 6, 304
  - `src/components/ai-assistant/chat/assistant-chat-panel.tsx`: 29
  - `src/components/ai-assistant/chat/assistant-chat-parts.tsx`: 138, 187, 319, 409, 430, 477, 531, 617, 721, 939, 1004, 1299, 1657
  - `src/components/ai-assistant/chat/assistant-chat-rail.tsx`: 181
  - `src/components/ai-assistant/chat/assistant-chat-settings.tsx`: 5
  - `src/components/ai-assistant/chat/assistant-chat-thread.tsx`: 62, 405
  - `src/components/ai-assistant/chat/assistant-chat.css`: 1
  - `src/components/ai-assistant/chat/bolu-thinking-orb.tsx`: 2, 20, 45
  - `src/components/ai-assistant/chat/index.ts`: 2
  - `src/components/ai-assistant/chat/types.ts`: 2
  - `src/lib/ai-assistant/bolu-audit.ts`: 2
  - `src/lib/ai-assistant/bolu-commercial-language.ts`: 2, 448, 647
  - `src/lib/ai-assistant/bolu-data.ts`: 179, 181
  - `src/lib/ai-assistant/bolu-document-ops.ts`: 2
  - `src/lib/ai-assistant/bolu-document-service.ts`: 2, 92, 93, 220, 250, 319, 329, 334, 338, 339, 372, 638, 918, 1179, 1181, 1511, 1521, 1548, 1583, 1639, 1821, 1846, 1910
  - `src/lib/ai-assistant/bolu-export.ts`: 2
  - `src/lib/ai-assistant/bolu-formatting.ts`: 2
  - `src/lib/ai-assistant/bolu-gate2-result.ts`: 2
  - `src/lib/ai-assistant/bolu-generation.ts`: 2
  - `src/lib/ai-assistant/bolu-haptics.ts`: 2
  - `src/lib/ai-assistant/bolu-intelligence.ts`: 2
  - `src/lib/ai-assistant/bolu-mock-provider.ts`: 2
  - `src/lib/ai-assistant/bolu-narration.ts`: 2
  - `src/lib/ai-assistant/bolu-operations.ts`: 2, 189, 192, 249, 503, 512, 903, 1326, 1518, 1531, 1544, 1561, 1569, 1588, 1656, 2256, 2444, 2502
  - `src/lib/ai-assistant/bolu-preferences.ts`: 2
  - `src/lib/ai-assistant/bolu-presentation.ts`: 2
  - `src/lib/ai-assistant/bolu-prompt.ts`: 2
  - `src/lib/ai-assistant/bolu-proposal-engine.ts`: 2
  - `src/lib/ai-assistant/bolu-reducer.ts`: 2
  - `src/lib/ai-assistant/bolu-suggestions.ts`: 2, 138, 252
  - `src/lib/ai-assistant/bolu-thread-actions.ts`: 2
  - `src/lib/ai-assistant/bolu-titles.ts`: 2
  - `src/lib/ai-assistant/bolu-usage-ledger.ts`: 2
  - `src/lib/ai-assistant/hooks/types.ts`: 2
  - `src/lib/ai-assistant/hooks/useBoluConversations.ts`: 2
  - `src/lib/ai-assistant/hooks/useBoluNarration.ts`: 41
  - `src/lib/ai-assistant/hooks/useBoluThread.ts`: 2
  - `src/lib/ai-assistant/provider-catalog.ts`: 7
  - `src/lib/ai-assistant/routing/bolu-account-pool.ts`: 2
  - `src/lib/ai-assistant/routing/bolu-balance-sync.ts`: 2
  - `src/lib/ai-assistant/routing/bolu-error-classifier.ts`: 2, 179, 194, 209, 224, 266, 296, 315
  - `src/lib/ai-assistant/routing/bolu-policy-router.ts`: 2
  - `src/lib/ai-assistant/routing/bolu-provider-catalog.ts`: 2

Cleanup regexes in `assistant-chat-thread.tsx`, `bolu-generation.ts`, and `bolu-proposal-engine.ts` were left unchanged.

`bolu-prompt.ts` still contains the dash prohibition in its model instruction strings at lines 32 and 114: `NEVER use em dashes (U+2014) or en dashes (U+2013) in replies.`

## 5. Verification

### Typecheck

- `bun run audit:load` exit code: `0`.
- `bun run typecheck` (`tsc --noEmit`) exit code: `0`.
- Error lines: none.
- No `bun run build` was run.

### Tests

Command tested the new rendering assertions and all requested Bolu chat suites:

```bash
bun test \
  src/tests/ai-assistant/bolu-decision-card.test.ts \
  src/tests/ai-assistant/bolu-commercial-approval-lifecycle.test.ts \
  src/tests/ai-assistant/bolu-commercial-and-gate-lifecycle.test.js \
  src/tests/ai-assistant/bolu-clerk-behaviour-fix.test.ts \
  src/tests/ai-assistant/bolu-business-context-parity.test.js
```

Result: **74 pass, 0 fail**. Test exit code: `0`.

Per-file pass counts:

- `bolu-decision-card.test.ts`: 7 pass (includes 2 new rendering tests)
- `bolu-commercial-approval-lifecycle.test.ts`: 22 pass
- `bolu-commercial-and-gate-lifecycle.test.js`: 19 pass
- `bolu-clerk-behaviour-fix.test.ts`: 15 pass
- `bolu-business-context-parity.test.js`: 11 pass

### Approve, Reject, and Save Handler Check

`git diff` on handler-related files:

- `assistant-chat-parts.tsx`: no added or removed lines in `handleApprove`, `handleReject`, `onApproveGate1`, or `onRejectGate1`.
- `assistant-chat-panel.tsx`: no added or removed lines in `handleApprove`, `handleReject`, `handleConfirm`, or their gate props.
- `BoluChatWorkspace.tsx`: no added or removed lines in `approveGate1`, `rejectGate1`, or `confirmGate2Save`.
- `useBoluThread.ts`: no hunks inside `approveGate1`, `rejectGate1`, or `confirmGate2Save` bodies. The only related additions are the pre-existing typed-consent branch and its `approveGate1Ref` declaration and assignment.
- `bolu-document-service.ts`, `bolu-reducer.ts`, `bolu-gate2-result.ts`, `api/`, and `server.ts`: no diff.

## 6. Open Items and Deployment

### Open items left unchanged

1. Typed consent in `src/lib/ai-assistant/hooks/useBoluThread.ts:463-475` still checks `isBoluProposalConsent(clean)` and sends a short "yes" response to `approveGate1Ref.current(activeProposal.opId)`. This is not part of this task and was not changed. It remains an open decision for the operator.
2. `src/components/ai-assistant/chat/BoluChatWorkspace.tsx:187-207` has a client-side retry in `loadLivePool` that retries the provider status read once and keeps the last known state on failure. This is a client-side change, separate from the pool logic, and was left as is.

### Deployment reachability

- **Vercel redeploy: yes.** Client files changed: `DecisionCard.tsx`, `BoluChatWorkspace.tsx`, `assistant-chat-parts.tsx`, `assistant-chat-panel.tsx`, `assistant-chat-thread.tsx`.
- **Cloudzyro redeploy: yes.** Server-reachable files changed:
  - `src/lib/ai-assistant/bolu-formatting.ts` (imported by `bolu-prompt.ts`, which `api/bolu-chat.ts` imports).
  - `src/lib/ai-assistant/bolu-operations.ts` (imported by `api/bolu-approve.ts` and `api/bolu-save.ts`).
  - `src/lib/ai-assistant/bolu-presentation.ts` (imported by `bolu-document-service.ts`, which `api/bolu-save.ts` imports).
- `bolu-prompt.ts` itself was not changed in this task.
