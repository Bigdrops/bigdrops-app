# Cloudzyro MCP Tool Availability Check

**Check date:** 2026-12-07 (Africa/Lagos)  
**Scope:** Read-only tool and local OAuth expiry check. No Cloudzyro actions were performed.

## MCP tools

**OBSERVATION:** No Cloudzyro MCP tools were visible in this session. The tool inventory contained no tools with Cloudzyro in their name or description.

| Required tool | Status |
| --- | --- |
| `get_upload_link` | Absent |
| `deploy_upload` | Absent |
| `get_deployment` | Absent |

Because none were available, no deployment-status call was made. No version, live status, or console URL was retrieved by MCP.

## OAuth token file

**OBSERVATION:** `C:\Users\DELL\.gemini\mcp-oauth-tokens.json` is present. Its recorded expiry time has passed (**expired**). Token contents and values were not printed or copied.

**Next step:** The OAuth refresh procedure in `docs/integrations/cloudzyro-deployment.md` §4.4 is required. It was not performed as this task prohibits refresh actions.

## Repository state

**HEAD:** `8513959937ab894aa37906380919451c001d7763`

**`git status --short` before creating this report:**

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
?? src/pages/settings/SystemLogEntryCard.tsx
?? src/pages/settings/SystemLogFilters.tsx
?? write_file.js
```

The report is the only file created for this check. Existing repository changes were preserved; attribution of the pre-existing work is unknown.

**Tools unavailable**
