# Bolu: Separate Decision Card, Model Suggestions, and Dash Cleanup

Date: 2026-12-16 (HEAD `508bc60a8759224777744f9a7728f6075c58dc04`)
Scope: UI and behaviour fix in Bolu chat. No commit, no push, no deploy, no database writes, no `bun run build`.
Gate 1, Gate 2, approval tokens, save logic, and the provider pool were not changed.

## 1. Component Separation

### 1.1 Prior Locations
- `src/components/ai-assistant/chat/assistant-chat-parts.tsx`:
  - `ProposalClarificationCard` (lines 1297 to 1388), rendered inside `ProposalCardView` (lines 1897 to 1903) using `proposal.clarification` (`BoluClarification`) and `onAnswerClarification`.
  - `ProposalRecommendations` (lines 1402 to 1470), rendered inside `ProposalCardView` (lines 1890 to 1894) using `proposal.commercialRecommendations` (`BoluCommercialRecommendation[]`) and `onDecideRecommendation`.
  - Fixed suggestions list inside `ProposalCardView` (lines 1876 to 1887) using `proposal.suggestions` (`string[]`).
- `src/components/ai-assistant/chat/assistant-chat-panel.tsx`:
  - `InvoicePanel` rendered `ProposalClarificationCard` (lines 433 to 441) using `proposal.clarification` and `onAnswerClarification`.
- `src/components/ai-assistant/chat/assistant-chat-thread.tsx`:
  - Passed `onAnswerClarification` and `onDecideRecommendation` to `ProposalCardView`.

### 1.2 New `DecisionCard` and Clean Proposal Card
- Created `src/components/ai-assistant/chat/DecisionCard.tsx` (exported from `src/components/ai-assistant/chat/index.ts`), rendered inside `composerZoneNode` directly above the composer in `src/components/ai-assistant/chat/BoluChatWorkspace.tsx` across all viewport layouts (`fold-closed`, `fold-open`, `tablet`, `desktop`).
- `DecisionCard` displays one pending clarification or model suggestion at a time with:
  - A status line (`{total} items need your input`) when more than one item is pending;
  - The question or suggestion text;
  - Tappable numbered options (`1`, `2`, ...) with a `Recommended` badge only when `recommended: true` is supplied;
  - A final `Something else...` row that opens an inline free-text input;
  - `1 of N` with Previous/Next controls when `N > 1`;
  - `Later`, which defers the card (`deferredDecisionOpId`) while leaving the draft `pending_approval`, with a `Decisions (N)` button in the `ProposalCardView` header to reopen it.
- Answering a clarification calls `answerBoluClarification` (existing clarification answer path). Applying a suggestion sends an edit message through `handleSend` (existing user edit path). Neither calls approve, reject, or save.
- Removed clarification, fixed suggestion, and wording recommendation blocks from `ProposalCardView` (`assistant-chat-parts.tsx`) and `InvoicePanel` (`assistant-chat-panel.tsx`).

## 2. Model-Powered Suggestions and Follow-Up Chips
- Prior fixed rules in `src/lib/ai-assistant/bolu-commercial-language.ts`:
  - `buildCommercialSuggestions` (lines 789 to 823) emitted hardcoded strings including `'Payment terms are not set on this draft.'` (line 815) and `'A unit (for example pcs, m or bags) would make ... clearer.'` (line 811).
  - `buildCommercialRecommendations` / `recommendationReason` (lines 668 to 705) emitted `'Corrects capitalisation or spacing without changing the supplied words.'` (line 674).
- Changes:
  - Removed the fixed suggestion rules from `buildCommercialSuggestions` (now returns `[]`) and removed the `buildCommercialSuggestions(...)` call in `src/lib/ai-assistant/bolu-proposal-engine.ts`.
  - Updated `recommendationReason` / `buildCommercialRecommendations` in `src/lib/ai-assistant/bolu-commercial-language.ts` to skip capitalisation/spacing-only differences and only emit recommendations when unit notation or spelling changes.
  - Extended `BoluOperationContract` (`src/lib/ai-assistant/bolu-operations.ts`), `BOLU_DOCUMENT_OPERATIONS` (`src/lib/ai-assistant/bolu-prompt.ts`), `interpretBoluProposal` (`src/lib/ai-assistant/bolu-proposal-engine.ts`), and `bolu-generation.ts` to support up to 3 optional `suggestions` (`{ field, text, options? }`) and up to 3 optional `followUpChips` per turn.
  - Updated `BoluChatWorkspace.tsx` to read follow-up chips from the latest completed assistant turn (`metadata.followUpChips` / `activeProposal.followUpChips`) before falling back.

## 3. Dash Cleanup
- Replaced user-visible U+2014 (`—`) and U+2013 (`–`) occurrences in:
  - `src/components/ai-assistant/chat/assistant-chat-parts.tsx` (lines 39, 78, 142, 143, 144, 147, 160, 224, 254, 302, 303, 359, 508, 718, 1422, 1426, 1429).
  - `src/lib/ai-assistant/bolu-prompt.ts` (lines 32, 110).
- Added/updated the typography rule in `bolu-prompt.ts`: `NEVER use em dashes (U+2014) or en dashes (U+2013) in replies. Use a comma, colon or full stop instead.`
- Re-ran regex scan for `[\u2013\u2014]`: zero matches in user-visible strings across all touched UI files and `bolu-prompt.ts`.

## 4. Tests and Assertion Change
- New test suite `src/tests/ai-assistant/bolu-decision-card.test.ts` (5 tests, 5 pass, 0 fail).
- Updated 1 assertion in `src/tests/ai-assistant/bolu-commercial-and-gate-lifecycle.test.js` (lines 238 to 250):
  - Old: `test('Suggestions are grounded and optional, and never block the proposal', ...)` asserting `1.5mm² blue`, `No amount was supplied`, and `Payment terms`.
  - New: `test('Fixed suggestion rules are removed and return empty by default', ...)` asserting `assert.deepEqual(suggestions, [])`.
- Targeted Bolu chat test run (`bolu-decision-card.test.ts`, `bolu-commercial-approval-lifecycle.test.ts`, `bolu-commercial-and-gate-lifecycle.test.js`, `bolu-clerk-behaviour-fix.test.ts`): **61 pass, 0 fail**.

## 5. Deployment Reachability
- **Cloudzyro backend (`api/bolu-chat.ts`):** `api/bolu-chat.ts` (line 32) imports `src/lib/ai-assistant/bolu-prompt.ts`, which imports `src/lib/ai-assistant/bolu-commercial-language.ts`. Both `bolu-prompt.ts` and `bolu-commercial-language.ts` changed, so a **Cloudzyro redeploy is required**.
- **Vercel frontend:** Client files changed (`DecisionCard.tsx`, `BoluChatWorkspace.tsx`, `assistant-chat-parts.tsx`, `assistant-chat-panel.tsx`, `assistant-chat-thread.tsx`, `index.ts`, `bolu-operations.ts`, `bolu-proposal-engine.ts`, `bolu-generation.ts`, `bolu-commercial-language.ts`, `bolu-prompt.ts`), so a **Vercel redeploy is required**.
