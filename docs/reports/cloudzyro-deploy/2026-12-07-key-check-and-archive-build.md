# Key Literal Check and Cloudzyro Archive Build

**Date:** 2026-12-07  
**Scope:** Local test-fixture hygiene and archive preparation only. No Cloudzyro actions, uploads, deployments, database commands, or production changes occurred.

## Key-like literal scan

Scanned `src/tests/`, `api/`, `src/lib/`, and `server.ts` for the requested `sk-`, `sk_live`, `sk_test`, long `eyJ` strings, and long values assigned to key/secret/token names. **No real-looking credential was found.**

| File and line | Masked match | Classification |
| --- | --- | --- |
| `src/tests/ai-assistant/bolu-save-diagnostic-edit-remediation.test.ts:30` | `eyJt…7890` (two matching JWT segments) | Placeholder: synthetic JWT used to exercise redaction |
| `src/tests/ai-assistant/bolu-save-diagnostic-edit-remediation.test.ts:31` | `sk-t…3456` | Placeholder: synthetic API-key fixture |
| `src/tests/ai-assistant/bolu-save-diagnostic-edit-remediation.test.ts:39` | `sk-t…3456` | Placeholder: matching assertion literal |

The long-string scan also matched 12 generated `foreignKeyName` schema identifiers in `src/lib/database.types.ts`. These are non-credential metadata false positives (not real-looking credentials or placeholders):

| File and line | Masked identifier | Classification |
| --- | --- | --- |
| `src/lib/database.types.ts:93` | `devi…fkey` | Non-credential metadata false positive |
| `src/lib/database.types.ts:100` | `devi…fkey` | Non-credential metadata false positive |
| `src/lib/database.types.ts:211` | `enti…fkey` | Non-credential metadata false positive |
| `src/lib/database.types.ts:243` | `enti…fkey` | Non-credential metadata false positive |
| `src/lib/database.types.ts:410` | `perm…fkey` | Non-credential metadata false positive |
| `src/lib/database.types.ts:445` | `perm…fkey` | Non-credential metadata false positive |
| `src/lib/database.types.ts:549` | `push…fkey` | Non-credential metadata false positive |
| `src/lib/database.types.ts:556` | `push…fkey` | Non-credential metadata false positive |
| `src/lib/database.types.ts:627` | `work…fkey` | Non-credential metadata false positive |
| `src/lib/database.types.ts:634` | `work…fkey` | Non-credential metadata false positive |
| `src/lib/database.types.ts:678` | `work…fkey` | Non-credential metadata false positive |
| `src/lib/database.types.ts:713` | `work…fkey` | Non-credential metadata false positive |

### Test-fixture replacements

In the already modified diagnostic test file, the fake API-key fixture and its assertion were changed from masked `sk-t…CTED` to masked `sk-t…3456`. The replacement remains clearly synthetic and is long enough to exercise the redactor's API-key pattern.

The prior synthetic session text did not form a JWT, which made the existing JWT-redaction assertion fail. It was replaced with a synthetic three-part JWT (masked `eyJt…lder`), and the assertion now verifies that its `eyJtestheader` prefix is absent. No production code was changed. The test file was already modified in the initial worktree, so attribution of its other changes is uncertain.

## Start command

`package.backend.json` defines `"start": "bun run server"` and `"server": "bun server.ts"`. A previously observed Cloudzyro deploy screen described a Node app using `npm start`, so there is a start-command mismatch risk. The saved Cloudzyro start command must be confirmed by the operator before deployment. No Cloudzyro settings were changed.

## Archive build and inspection

Built with `node scripts/build-cloudzyro-backend-zip.cjs` using a new unique temporary directory so no previous archive was overwritten.

- Archive: `C:\Users\DELL\AppData\Local\Temp\cloudzyro-prep-b45864659cc141608779fc9204976d1b\cloudzyro-server-only.zip`
- Size: 6,823,895 bytes
- SHA-256: `BF19972193A0054D8ECE91B723EB49D74D53700AB69D6968A06A06BE44C0FDCE`
- Build exit code: 0
- `.env*` and `.vault-runtime.env` entries: 0
- Symbolic-link entries: 0
- `package.json` byte hash matches `package.backend.json`: yes
- Required `package.json`, `server.ts`, `api/`, `src/`, and `public/` entries: present
- Root `supabase/` entries: 0
- `vite`, `react`, `node_modules/`, `.git/`, `dist/`, `bun.lock`, and `android/` entries: 0
- Staging directory after successful build: absent

The archive contains three nested `src/supabase/` entries because the explicit packaging strategy copies the selected `src/` tree. The repository-root `supabase/` directory is not included. Filename inspection does not establish that benign-named regular files contain no secret bytes.

The archive is local and was not uploaded.

## Verification

- `bun run audit:load`: passed, exit 0. The audit printed existing size, broad-query, and heavy-limit warnings.
- `bun run typecheck`: passed, exit 0.
- `bun test src/tests/ai-assistant/bolu-save-diagnostic-edit-remediation.test.ts`: final run passed, 14 passed, 0 failed. An earlier run exposed the malformed fake JWT fixture; that fixture was corrected before the passing run.
- `bun test src/tests/ai-assistant/server.test.ts`: passed, 21 passed, 2 skipped, 0 failed. The two actual filesystem symlink tests were skipped because this Windows host does not permit their symlink creation; archive metadata nevertheless contains no symlink entries.

## Repository state

**HEAD:** `8513959937ab894aa37906380919451c001d7763`

The worktree was already non-clean. Before the report was created, `git status --short` showed the existing modified and untracked files below. The diagnostic test file was among the pre-existing modified files.

```text
 M api/bolu-provider-config.ts
 M src/components/ai-assistant/chat/BoluChatWorkspace.tsx
 M src/components/ai-assistant/chat/assistant-chat.css
 M src/lib/errorRegistry.ts
 M src/pages/settings/SystemLogsSettingsSection.tsx
 M src/pages/settings/bolu-provider/ConnectionDialog.tsx
 M src/tests/ai-assistant/bolu-failover-and-custom-pool.test.ts
 M src/tests/ai-assistant/bolu-model-manager-and-picker.test.ts
 M src/tests/ai-assistant/bolu-operational-activation-corrections.test.js
 M src/tests/ai-assistant/bolu-per-connection-model-selection.test.js
 M src/tests/ai-assistant/bolu-phase2-remediation.test.js
 M src/tests/ai-assistant/bolu-provider.test.js
 M src/tests/ai-assistant/bolu-routing-engine.test.js
 M src/tests/ai-assistant/bolu-save-diagnostic-edit-remediation.test.ts
 M src/tests/ai-assistant/bolu-secret-vault.test.js
 M src/tests/ai-assistant/bolu-stage-3a2-modify-parity.test.js
 M src/tests/ai-assistant/bolu-stage3-task-ownership.test.ts
 M src/tests/ai-assistant/bolu-ui-remediation.test.ts
 M src/tests/ai-assistant/bolu-vault-recovery-and-classification.test.ts
 M src/tests/ai-assistant/provider-adapters.test.js
 M src/tests/ai-assistant/server.test.ts
 M src/tests/critical/documentShareEmailDelivery.test.js
 M src/tests/critical/waybillRenderEngine.test.ts
?? .perch/mcp.json.bak
?? .sidebar-lab-harness/cache/
?? .sidebar-lab-harness/shots/
?? build_file.py
?? docs/reports/bolu-provider/
?? docs/reports/cloudzyro-deploy/2026-12-06-mcp-tool-availability-check.md
?? src/hooks/useSystemLogUrlState.ts
?? src/pages/settings/SystemLogEntryCard.tsx
?? src/pages/settings/SystemLogFilters.tsx
?? src/tests/critical/systemLogsUrlState.test.js
?? src/tests/visual/
?? write_file.js
```

This task changed only the two fake literals and associated assertion in the diagnostic test file and created this report. Other existing work was preserved; ownership of the pre-existing and concurrently appearing changes is uncertain. The archive is outside the repository.

### Final `git status --short`

Captured after the report was created. Additional modified and untracked files had appeared since the pre-report snapshot; they were preserved and are not attributed to this task.

```text
 M api/bolu-provider-config.ts
 M src/components/ai-assistant/chat/BoluChatWorkspace.tsx
 M src/components/ai-assistant/chat/assistant-chat.css
 M src/lib/ai-assistant/hooks/useBoluThread.ts
 M src/lib/errorRegistry.ts
 M src/pages/settings/SystemLogsSettingsSection.tsx
 M src/pages/settings/bolu-provider/ConnectionDialog.tsx
 M src/tests/ai-assistant/bolu-failover-and-custom-pool.test.ts
 M src/tests/ai-assistant/bolu-model-manager-and-picker.test.ts
 M src/tests/ai-assistant/bolu-operational-activation-corrections.test.js
 M src/tests/ai-assistant/bolu-per-connection-model-selection.test.js
 M src/tests/ai-assistant/bolu-phase2-remediation.test.js
 M src/tests/ai-assistant/bolu-provider.test.js
 M src/tests/ai-assistant/bolu-routing-engine.test.js
 M src/tests/ai-assistant/bolu-save-diagnostic-edit-remediation.test.ts
 M src/tests/ai-assistant/bolu-secret-vault.test.js
 M src/tests/ai-assistant/bolu-stage-3a2-modify-parity.test.js
 M src/tests/ai-assistant/bolu-stage3-task-ownership.test.ts
 M src/tests/ai-assistant/bolu-ui-remediation.test.ts
 M src/tests/ai-assistant/bolu-vault-recovery-and-classification.test.ts
 M src/tests/ai-assistant/provider-adapters.test.js
 M src/tests/ai-assistant/server.test.ts
 M src/tests/critical/documentShareEmailDelivery.test.js
 M src/tests/critical/waybillRenderEngine.test.ts
?? .perch/mcp.json.bak
?? .sidebar-lab-harness/cache/
?? .sidebar-lab-harness/shots/
?? build_file.py
?? docs/reports/bolu-provider/
?? docs/reports/cloudzyro-deploy/2026-12-06-mcp-tool-availability-check.md
?? docs/reports/cloudzyro-deploy/2026-12-07-key-check-and-archive-build.md
?? src/components/ai-assistant/chat/BoluOfflineBanner.tsx
?? src/hooks/useSystemLogUrlState.ts
?? src/lib/ai-assistant/bolu-send-queue.ts
?? src/lib/ai-assistant/hooks/useBoluSendQueue.ts
?? src/pages/settings/SystemLogEntryCard.tsx
?? src/pages/settings/SystemLogFilters.tsx
?? src/tests/ai-assistant/bolu-offline-send-queue.test.ts
?? src/tests/critical/systemLogsUrlState.test.js
?? src/tests/visual/
?? write_file.js
```

**Status: Ready to upload.** This means the local key scan and archive filename/metadata checks passed; it does not confirm Cloudzyro's configured start command or authorize an upload.
