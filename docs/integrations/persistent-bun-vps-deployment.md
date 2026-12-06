# Deploying a Persistent Bun Backend on Auto-Detecting PaaS/VPS

**Path:** `docs/integrations/persistent-bun-vps-deployment.md`
**Author:** BIGDROPS Architecture  
**Context:** Decoupling a React and Vite frontend from a persistent Bun backend within a single monorepo.

---

## 1. Architectural Overview

The BOUXRE application uses two distinct hosting environments:
- **Frontend:** Hosted on Vercel as a static Single Page Application (SPA).
- **Backend:** Hosted on a Platform as a Service (PaaS) or Virtual Private Server (VPS) as a persistent Bun container.

Serverless platforms enforce execution timeouts and stateless environments. Applications that require WebSocket connections, streaming AI responses, or persistent database connection pools need a continuous runtime. 

This document defines the sanitized deployment payload strategy. This strategy deploys a standalone server entry point (`server.ts`) without triggering frontend build tools on auto-detecting platforms.

---

## 2. Platform Buildpack Auto-Detection Failure

Modern PaaS providers (such as Cloudzyro, Railway, and Render) use buildpacks (such as Railpack or Nixpacks) to detect project types. The buildpack scans `package.json` and the repository root.

When the buildpack detects `vite`, `react`, or `vite.config.js`, the following failure sequence occurs:

1. The buildpack classifies the application as a **Static SPA**.
2. The buildpack runs the frontend build script (`npm run build`).
3. The buildpack creates an Nginx container and maps the web root to the `/dist` directory.
4. If `package.json` overrides the build script to skip Vite, no `/dist` directory is generated.
5. The container build fails with `exit code 1` because Docker cannot find `/dist`.

To deploy a persistent Node.js or Bun server, the deployment payload must exclude all frontend configuration and dependency markers.

---

## 3. Sanitized Archive Strategy

A sanitized archive forces the buildpack to select a Node.js or Bun server runtime instead of an Nginx container.

### 3.1 Security Verification
Before creating the archive, verify that source files do not contain plain-text credentials:
- Check all source files for API keys, bearer tokens, and database passwords.
- Configure credentials only through platform environment variables.
- Do not include local environment files (`.env`) in the archive.

### 3.2 Sanitized Manifest (`package.json`)
For this repository, use `package.backend.json` as the authoritative backend manifest. The Cloudzyro packager copies it to the archive root as `package.json`; do not hand-prune the root `package.json` or change backend dependency declarations for packaging.

The current backend manifest starts with `"start": "bun run server"`, which calls `"server": "bun server.ts"`.

### 3.3 Archive Exclusions
When packaging the `.zip` or `.tar` archive, apply the following exclusion rules:

| Item | Reason for Exclusion |
| :--- | :--- |
| `node_modules/` | The target platform must install native binaries for its operating system. |
| `.git/` | Prevents unnecessary archive size. |
| `dist/` | Prevents buildpack confusion between pre-built assets and server code. |
| Any basename beginning with `.env` (case-insensitive) | Prevents inclusion of local environment files and similarly named files. |
| `.vault-runtime.env` and filenames ending in `.vault-runtime.env` | Prevents inclusion of local vault runtime environment files. |
| Symbolic links | Prevents copying files or directories through links. |
| `vite.config.js` | Prevents the buildpack from classifying the project as a Vite frontend. |
| `index.html` | Prevents the buildpack from configuring static web routing. |
| `bun.lock` | Prevents `--frozen-lockfile` failures caused by pruned dependencies. |

> [!IMPORTANT]
> The modified `package.json` contains fewer dependencies than the original `bun.lock`. If the lockfile is included, the platform runs `bun install --frozen-lockfile` and aborts. Excluding `bun.lock` forces a clean dependency resolution for backend modules only.

### 3.4 Packaging Command
Build this repository's archive from the repository root with the existing packager:

```sh
bun scripts/build-cloudzyro-backend-zip.cjs
```

The script keeps the explicit backend input list and copies `package.backend.json` as `package.json`. It checks that the source root and selected `api/`, `src/`, and `public/` roots are real directories. It checks that `package.backend.json` and `server.ts` are regular files and that `tsconfig.json`, when present, is a regular file. It rejects symlinked roots or explicit files before staging. Recursive traversal skips symlinks and copies regular files only. It excludes every basename beginning with `.env` (case-insensitively), `.vault-runtime.env`, and filenames ending in `.vault-runtime.env`. It removes staging after successful packaging and after failures during staging or archive creation. Preflight failures occur before staging is touched, so an existing stage remains unchanged. Do not substitute a generic archive command that bypasses these checks. Inspect the archive by listing names and metadata only; do not print or extract environment or credential contents. Filename inspection cannot detect secret data inside a benign-named regular file.

### 3.5 Runtime Environment Policy
The server reads the repository-root `.env` only when `NODE_ENV` is exactly `development`. Missing or any other value does not enable `.env` loading. Existing process environment values, including empty strings, remain authoritative. The server never loads `.vault-runtime.env`. Production values must come from the host's platform environment configuration; local `.env` values are not copied into the backend archive.

The root local development command `bun run start` sets `NODE_ENV=development` through `cross-env`. The backend manifest's production start path is `bun run server` -> `bun server.ts` and does not set development mode. Set and verify `NODE_ENV=production` in each production runtime through the host's authorized process inspection; a dashboard setting alone does not prove the effective process environment. Cloudzyro's current live value remains unverified by this repository guide.

---

## 4. Deployment Procedure

Follow these steps to deploy to a PaaS:

1. **Create Container:** If an earlier deployment failed as a static site, delete the cached instance and create a new service.
2. **Upload Archive:** Send the sanitized archive to the deployment endpoint.
3. **Observe Build:**
   - The buildpack detects `package.json` without Vite indicators.
   - The buildpack selects the Bun runtime.
   - The platform executes `bun install` without frozen lockfile restrictions.
   - The platform runs the backend manifest's `"start": "bun run server"`, which invokes `"server": "bun server.ts"`.
4. **Configure Environment:** Supply `SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` through the host's platform environment settings. The service-role key must remain compatible with existing `key_version` 1 provider records; do not rotate or replace it casually. If production contains `key_version` 2 provider records, the matching `BOLU_ENCRYPTION_KEY` is also required. Do not copy local `.env` values into the archive. Configure provider API keys only when the database provider pool does not supply an active connection. Never expose server credentials through frontend `VITE_*` variables. See the [Cloudzyro guide](./cloudzyro-deployment.md) for the repository-specific variable matrix. Verify the effective process environment through authorized host controls; dashboard configuration alone does not prove what the running process receives.

---

## 5. Implementation for Virtual Private Servers (VPS) and Docker

When deploying to a raw virtual machine or container host, use the generated archive as the Docker build context. Extract it into an isolated temporary directory, add the Dockerfile there, and do not build from the unsanitized repository root. This keeps the archive's environment-file and symlink checks in effect. Use a Dockerfile such as:

```dockerfile
FROM oven/bun:1 AS base
WORKDIR /app

# 1. Install from the sanitized archive manifest
COPY package.json ./

# 2. Install backend dependencies without frozen lockfile
RUN bun install

# 3. Copy files from the sanitized archive context
COPY server.ts tsconfig.json ./
COPY src/ ./src/
COPY api/ ./api/
COPY public/ ./public/

# 4. Set production mode, expose the port, and launch
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
CMD ["bun", "run", "server"]
```

---

## 6. Frontend Integration

After the backend container is operational:

1. Copy the public backend URL (for example, `https://bourxe-api.cloudzyro.app`).
2. Open the Vercel project settings for the frontend application.
3. Update the `VITE_API_URL` environment variable with the backend domain.
4. Redeploy the frontend on Vercel to apply the updated configuration.
