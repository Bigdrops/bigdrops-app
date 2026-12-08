# Cloudzyro Redeploy Trigger Trace

- **Date:** 2026-12-08
- **Repository:** `C:\Users\DELL\Desktop\bigdrops-app`
- **HEAD:** `3678950dbd1ca3fc7cca450ec700aef5a46cdbc7`
- **Status:** **Completed**

## 1. Base state

`git rev-parse HEAD`:

```
3678950dbd1ca3fc7cca450ec700aef5a46cdbc7
```

`git status --short`:

```
 M opencode.json
 M src/components/ai-assistant/chat/BoluChatWorkspace.tsx
 M src/components/ai-assistant/chat/assistant-chat-thread.tsx
 M src/components/ai-assistant/chat/assistant-model-negotiation.tsx
 M src/components/app/AppShell.tsx
 M src/components/ui/toaster.tsx
 M src/context/DocumentQueryContext.tsx
 M src/lib/ai-assistant/bolu-capabilities.ts
 M src/lib/ai-assistant/hooks/useBoluConversations.ts
 M src/lib/ai-assistant/hooks/useBoluThread.ts
 M src/lib/designLabPreviews.ts
 M src/pages/settings/SystemLogPager.tsx
 M src/tests/ai-assistant/bolu-capabilities.test.js
?? .peek-lab-harness/
?? .perch/mcp.json.bak
?? .sidebar-lab-harness/cache/
?? .sidebar-lab-harness/shots/
?? build_file.py
?? docs/reports/bolu-chat/
?? src/components/design-lab/document-peek-lab/
?? src/components/ui/pagination.tsx
?? src/lib/ai-assistant/bolu-auto-switch.ts
?? src/pages/DocumentPeekLab.tsx
?? src/tests/ai-assistant/bolu-auto-switch-bound.test.ts
?? write_file.js
```

## 2. Entry points and reachable set

Entry points (what the Cloudzyro archive runs through `bun server.ts`, per `package.backend.json`):

`server.ts`, `api/bolu-chat.ts`, `api/bolu-save.ts`, `api/bolu-approve.ts`, `api/bolu-provider-config.ts`, `api/ai-usage.ts`, `api/upload-payment-attachment.ts`, `api/edit-payment-caption.ts`.

Method: breadth-first trace of every relative, `@/` (mapped to `src/`), dynamic `import()`, `require()`, and side-effect import; `.js` specs are remapped to `.ts`/`.tsx`; package imports are not followed. Result: **123 reachable files** (8 entry points + 115 modules and assets). The full list with each file's shortest import chain is in the guide section `4.6 Redeploy triggers`.

## 3. Changed files vs reachable set

Reachable = **YES** means a Cloudzyro redeploy is triggered by that change.

| Changed file | Reachable | Import chain / reason |
| --- | --- | --- |
| `opencode.json` | No | tool config, never imported |
| `src/components/ai-assistant/chat/BoluChatWorkspace.tsx` | No | client-only |
| `src/components/ai-assistant/chat/assistant-chat-thread.tsx` | No | client-only |
| `src/components/ai-assistant/chat/assistant-model-negotiation.tsx` | No | client-only |
| `src/components/app/AppShell.tsx` | No | client-only |
| `src/components/ui/toaster.tsx` | No | client-only |
| `src/context/DocumentQueryContext.tsx` | No | client-only |
| **`src/lib/ai-assistant/bolu-capabilities.ts`** | **Yes** | `api/bolu-chat.ts > src/lib/ai-assistant/bolu-prompt.ts > src/lib/ai-assistant/bolu-capabilities.ts` |
| `src/lib/ai-assistant/hooks/useBoluConversations.ts` | No | client-only hook |
| `src/lib/ai-assistant/hooks/useBoluThread.ts` | No | client-only hook |
| `src/lib/designLabPreviews.ts` | No | client-only |
| `src/pages/settings/SystemLogPager.tsx` | No | client-only |
| `src/tests/ai-assistant/bolu-capabilities.test.js` | No | test file |
| `src/components/ui/pagination.tsx` (untracked) | No | client-only |
| `src/lib/ai-assistant/bolu-auto-switch.ts` (untracked) | No | client-only (imported by `BoluChatWorkspace`) |
| `src/pages/DocumentPeekLab.tsx` (untracked) | No | client-only |
| `src/tests/ai-assistant/bolu-auto-switch-bound.test.ts` (untracked) | No | test file |
| `src/components/design-lab/document-peek-lab/` (untracked) | No | client-only |
| `build_file.py`, `write_file.js`, `.perch/mcp.json.bak`, `.peek-lab-harness/`, `.sidebar-lab-harness/` | No | tooling, never imported |
| `docs/reports/bolu-chat/` | No | documentation |

### Known Bolu changes (reachability for each)

| File | Reachable | Import chain |
| --- | --- | --- |
| `bolu-capabilities.ts` | **Yes** | `api/bolu-chat.ts > bolu-prompt.ts > bolu-capabilities.ts` |
| `useBoluThread.ts` | No | client-only |
| `bolu-transport.ts` | **Yes** | `api/bolu-chat.ts > bolu-prompt.ts > bolu-formatting.ts > bolu-runtime.ts > bolu-transport.ts` |
| `bolu-provider-config.ts` (API) | **Yes** | it is the entry point `api/bolu-provider-config.ts` |
| `bolu-generation.ts` | No | client-only |
| `bolu-operations.ts` | **Yes** | `api/bolu-save.ts > bolu-operations.ts` |
| `bolu-commercial-derivation.ts` | **Yes** | `api/bolu-chat.ts > bolu-prompt.ts > bolu-formatting.ts > bolu-runtime.ts > bolu-proposal-engine.ts > bolu-commercial-derivation.ts` |
| `bolu-commercial-language.ts` | **Yes** | `api/bolu-chat.ts > bolu-prompt.ts > bolu-commercial-language.ts` |
| `bolu-commercial-state.ts` | **Yes** | `api/bolu-save.ts > bolu-operations.ts > bolu-commercial-state.ts` |
| `bolu-task-ownership.ts` | **Yes** | `api/bolu-chat.ts > bolu-prompt.ts > bolu-formatting.ts > bolu-runtime.ts > bolu-proposal-engine.ts > bolu-task-ownership.ts` |
| `bolu-approval-token.ts` | **Yes** | `api/bolu-save.ts > bolu-approval-token.ts` |
| `bolu-proposal-integrity.ts` | **Yes** | `api/bolu-save.ts > bolu-proposal-integrity.ts` |
| `bolu-send-queue.ts` | No | client-only |

Only `bolu-capabilities.ts` among these is actually modified in the current worktree; the rest are listed for reachability.

## 4. Findings: server-reachable code importing components, pages or hooks

- `src/lib/ai-assistant/bolu-document-service.ts` dynamically imports `@/pages/view-quotation-actions` (`await import('@/pages/view-quotation-actions')`, line 1766). That single edge pulls a large frontend subtree into the server graph.
- `src/pages/view-quotation-actions.ts` imports `src/components/quotation/exportQuotationCsv.ts` and `src/hooks/useSettings.js`.
- `src/hooks/useSettings.js` imports `src/hooks/useSafeAsyncTask.ts`.
- `src/domain/invoice/previewModel.ts` imports `src/components/pdf/industryAdapter.ts`, `table.ts` and `types.ts`.
- `src/components/pdf/industryAdapter.ts` imports `core/richText.ts` and `types.ts`; `src/components/pdf/table.ts` imports `types.ts`.
- `src/domain/invoice/projections/contentProjection.ts` and `src/lib/ai-assistant/bolu-document-service.ts` import `src/components/pdf/core/richText.ts`.
- `src/domain/pdf/resolver/commercial/purchaseOrderPreparedContract.ts` imports `src/components/pdf/types.ts`.

These are real edges in the server graph, so those component/page/hook files are part of the reachable set and do trigger a redeploy when changed.

## 5. Verdict

**Cloudzyro redeploy required.**

Responsible file: **`src/lib/ai-assistant/bolu-capabilities.ts`** - it is modified in the worktree and reachable from `api/bolu-chat.ts` through `src/lib/ai-assistant/bolu-prompt.ts`.

## 6. Guide update

Added subsection **`4.6 Redeploy triggers`** to `docs/integrations/cloudzyro-deployment.md` (rule, entry points, the 123-file reachable set with chains, client-only list, operator checklist, trace date and commit) - no other section was changed.

## 7. Limitations

- The trace is static (import-specifier scanning). Type-only imports are included; CSS or other non-JS assets are included only when imported by an exact path.
- No Cloudzyro tool was called and no deployment state was inspected, so the verdict follows the documented rule - a reachable file changed - not a live comparison with the last archive build.
