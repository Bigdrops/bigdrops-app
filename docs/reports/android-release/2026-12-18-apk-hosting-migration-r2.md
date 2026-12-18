# Android APK Hosting Migration to Cloudflare R2 Report

This report was written by Buffy on 2026-12-18 via Freebuff.

## Objective

Move Android APK release hosting from Supabase Storage (`app-releases`) to Cloudflare R2 (`bourereleases`). Keep Supabase DB (`app_release_policy`) for version metadata and update checks. Prevent the `consumed-ids.json` deadlock from recurring.

## Scope

- Release workflow: `.github/workflows/build-android-test-release.yml`.
- App updater discovery and fallback URL.
- Updater tests.
- Release state check on GitHub Releases for `run38` and `run39`.

Out of scope: commit, push, deployment, database writes, and the earlier unrelated edit in `scripts/cloudzyro-deploy.cjs`.

## Files changed

| File | Change |
| --- | --- |
| `.github/workflows/build-android-test-release.yml` | Replace Supabase Storage upload with Cloudflare R2 upload. Move upload and verification before GitHub Release creation. Set the public APK URL from `R2_PUBLIC_BASE_URL`. Replace Supabase Storage retention with R2 cleanup. Pass `VITE_R2_PUBLIC_BASE_URL` to the web build. |
| `src/lib/appUpdate/releaseDiscovery.ts` | Accept direct APK URLs from `*.r2.dev` and the configured `VITE_R2_PUBLIC_BASE_URL` host. Keep `/storage/v1/object/public/app-releases/` support for old metadata. |
| `src/hooks/useWebAndroidApk.ts` | Use `VITE_R2_PUBLIC_BASE_URL/BOUXRE-latest.apk` as the fallback APK URL. Keep the old Supabase URL when the variable is unset. |
| `src/tests/critical/releaseDiscovery.test.js` | Add R2 URL cases and an R2 direct-policy release test. |
| `docs/reports/android-release/2026-12-18-apk-hosting-migration-r2.md` | This report. |

## Skills used

Skills used: NONE
Documentation standard: ASD-STE100 Simplified Technical English

## Changes made

### 1. GitHub Actions workflow

- Replaced the Supabase Storage `curl` upload with `aws s3 cp` to Cloudflare R2. The step uses `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, and `R2_PUBLIC_BASE_URL` from repository secrets. It sets `AWS_DEFAULT_REGION: auto` and the two checksum environment variables to `when_required`.
- Uploads `${APK_NAME}` with `Content-Type: application/vnd.android.package-archive` and `Cache-Control: public, max-age=31536000, immutable`.
- Uploads `BOUXRE-latest.apk` with `Cache-Control: no-cache, max-age=0, must-revalidate`.
- Added an unauthenticated download and SHA-256 check of `${R2_PUBLIC_BASE_URL%/}/${APK_NAME}` before GitHub Release creation.
- Moved the read-only policy state check before upload and release creation. A rejected or conflicting version stops before any R2 upload, release publication, or database write.
- Policy update and consumed-ID ledger steps now use the R2 public URL.
- Kept `Publish consumed-ID ledger asset` after R2 verification and before cleanup.
- Replaced the Supabase Storage retention block with R2 cleanup. Cleanup lists objects with `aws s3api list-objects-v2`. It deletes only `BOUXRE-release-*.apk` objects older than 48 hours that are not `$APK_NAME` and not `BOUXRE-latest.apk`. Cleanup errors emit a warning and exit 0 so a published release is not marked failed.
- Added `VITE_R2_PUBLIC_BASE_URL: ${{ secrets.R2_PUBLIC_BASE_URL }}` to the web build step.

### 2. Deadlock fix

Previously, `run40` failed because `run39` was published without `consumed-ids.json`. The latest release had no ledger, so the next run failed closed. The workflow now uploads and verifies the APK on R2 before it creates the GitHub Release. A failed external upload cannot publish a release without its ledger.

### 3. Release state check

- `gh release view test-release-run38 --json tagName,assets` shows `consumed-ids.json` (7,391 bytes) and the run38 APK.
- `gh release view test-release-run39 --json tagName,isDraft,assets` returned `release not found`.
- `gh release list --limit 5` shows `test-release-run38` as the latest release. No delete command was run in this task because the release was already deleted.

### 4. Required secrets and environment

Repository secrets required by the workflow:

- `R2_ACCOUNT_ID`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_BUCKET` (value: `bourereleases`)
- `R2_PUBLIC_BASE_URL` (no trailing slash)

Build-time environment variable for the web app:

- `VITE_R2_PUBLIC_BASE_URL` (set from `R2_PUBLIC_BASE_URL` in the workflow).

## Verification result

Verification:
- `bun test src/tests/critical/releaseDiscovery.test.js src/tests/critical/releaseGate.test.js`: passed (57 pass, 0 fail)
- Workflow YAML parse with `yaml` package: passed (36 steps)
- `bun run audit:load`: passed (exit 0, existing repository warnings only)
- `bun run typecheck`: passed (exit 0)
- `git status`: modified task files plus pre-existing unrelated changes
- `gh release view test-release-run38`: `consumed-ids.json` present
- `gh release view test-release-run39`: `release not found`
- Supabase db push: not applicable
- Android workflow run for run40: not run (requires commit, push, and GitHub Actions)
- `bun run build`: passed (exit 0, `tsc --noEmit`, `tsc --noEmit -p api/tsconfig.json`, and `vite build` completed in 2m 23s)

## Supabase push status

Not applicable. This task does not change SQL, migrations, or the `app_release_policy` table schema. Supabase DB remains the source of version metadata and update checks.

## Risks or limitations

- The workflow was checked by YAML parsing and static tests. It was not executed on GitHub Actions. The R2 upload, download probe, cleanup, and `aws` command behavior are unverified on the runner.
- The `aws` command uses the Cloudflare R2 S3 endpoint. The repository secrets must be set before run40.
- The app fallback URL uses `BOUXRE-latest.apk` (capitalized) when `VITE_R2_PUBLIC_BASE_URL` is set. Confirm the R2 object name matches this exact case.
- R2 cleanup runs after ledger publication. If cleanup fails, stale `BOUXRE-release-*.apk` objects remain until the next release. The workflow warns and exits 0 by design.
- The existing `scripts/cloudzyro-deploy.cjs` change is still uncommitted and is not part of this migration.

## Deferred work

1. Review and commit the four task files. Do not use `git add .`.
2. Push the commit and set the five R2 repository secrets in GitHub if they are not set.
3. Trigger run40 and confirm the R2 upload, public URL probe, policy update, ledger asset, and cleanup.
4. Confirm the Android app shows the R2 URL as its update download link after run40.
