# Bolu Backend Deploy to Cloudzyro - 2026-12-06

**Status: Blocked**

## 1. Repository state

- `HEAD`: `bda3d7ba6421344aa5ae8797e7e503e09196802d`
- Uncommitted work is present (pre-existing Bolu docs/reports/source changes and untracked harness files). Nothing was staged or altered.

## 2. Pre-deploy checks

| Check | Result |
|-------|--------|
| `bun run audit:load` | Completed; pre-existing bloat/query warnings |
| `bun run typecheck` | **PASS** |
| `bun test src/tests/ai-assistant/server.test.ts` | **18 pass, 2 skip, 0 fail** |

`api/bolu-approve.ts` and the `/api/bolu-approve` route in `server.ts` are present from the Stage 1 work.

## 3. `.env` handling finding (stop condition)

The guide (§4.1 step 5) says the packaging script copies the local `.env` into `src/lib/ai-assistant/.vault-runtime.env` inside the archive.

The current `scripts/build-cloudzyro-backend-zip.cjs` does **not** do that. It explicitly filters `.env*` and `.vault-runtime.env` out:

```
12: normalizedName.startsWith('.env') ||
13: normalizedName === '.vault-runtime.env' ||
14: normalizedName.endsWith('.vault-runtime.env')
...
114: // Copy directories: api, src, public (forbidden .env* files are filtered out)
```

Per the task instruction, I stopped instead of packaging or deploying with a script that differs from the documented procedure.

## 4. Deployment

**Not performed.**

- The Cloudzyro MCP tools (`get_upload_link`, `deploy_upload`, `get_deployment`) are not available in this session, so the upload/deploy procedure could not run.
- No archive was created for deployment, no upload was made, and no deployment version or console URL exists.

## 5. Post-deploy HTTP checks

**Not run** (nothing was deployed):

- `/health`
- `OPTIONS /api/bolu-save`
- `POST /api/bolu-save` (401 expected)
- `POST /api/bolu-approve` (401 expected)

## 6. Why blocked

1. The packaging script's `.env` handling differs from the documented deploy procedure; the task requires stopping and reporting.
2. The Cloudzyro MCP deployment tools are unavailable in this session.

## 7. Required next steps

- Decide whether `.vault-runtime.env` should be bundled again or whether the guide must be updated to match the hardened script.
- Provide/enable Cloudzyro MCP access for site `bourxe-api`.
- Then rerun the documented upload/deploy and health checks.

## 8. Frontend reminder

The Vercel frontend is **not** deployed. Until it is, Gate 2 saves will fail closed because the server-side approval route and token changes are not available to the deployed frontend.

No database migration, database command, Git write, or environment-variable change was performed.
