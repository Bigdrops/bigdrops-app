# Deploying a Persistent Bun Backend on an Auto-Detecting PaaS/VPS

**Path:** `docs/integrations/persistent-bun-vps-deployment.md`
**Author:** BOUXRE Architecture
**Purpose:** Separates a React and Vite frontend from a persistent Bun backend inside one monorepo.

---

## 1. Architectural Overview

BOUXRE uses two hosting environments:

- **Frontend:** Vercel serves the Single Page Application (SPA) as static files.
- **Backend:** A Platform as a Service (PaaS) or Virtual Private Server (VPS) runs a persistent Bun container.

Serverless platforms enforce execution timeouts and stateless environments. Some applications need a continuous runtime. Typical cases are WebSocket connections, streaming AI responses, and persistent database connection pools.

This document defines the sanitized deployment payload strategy. The strategy deploys a standalone server entry point (`server.ts`) without triggering frontend build tools on auto-detecting platforms.

---

## 2. Platform Buildpack Auto-Detection Failure

Modern PaaS providers (for example Cloudzyro, Railway, and Render) use buildpacks such as Railpack or Nixpacks to detect project types. The buildpack scans `package.json` and the repository root.

When the buildpack finds `vite`, `react`, or `vite.config.js`, this failure sequence occurs:

1. The buildpack classifies the application as a **Static SPA**.
2. The buildpack runs the frontend build script (`npm run build`).
3. The buildpack creates an Nginx container and maps the web root to the `/dist` directory.
4. If `package.json` overrides the build script and skips Vite, no `/dist` directory exists.
5. The container build fails with `exit code 1` because Docker cannot find `/dist`.

To deploy a persistent Node.js or Bun server, the deployment payload must exclude all frontend configuration and dependency markers.

---

## 3. Sanitized Archive Strategy

A sanitized archive forces the buildpack to select a Node.js or Bun server runtime instead of an Nginx container.

### 3.1 Security Verification

Before you create the archive, verify that source files contain no plain-text credentials:

- Check all source files for API keys, bearer tokens, and database passwords.
- Configure credentials only through platform environment variables.
- Do not include local environment files (`.env`) in the archive.

### 3.2 Sanitized Manifest (`package.json`)

Use `package.backend.json` as the authoritative backend manifest. The Cloudzyro packager copies it to the archive root as `package.json`. Do not hand-prune the root `package.json`. Do not change backend dependency declarations for packaging.

The current backend manifest starts with `"start": "bun run server"`, which calls `"server": "bun server.ts"`.

### 3.3 Archive Exclusions

When you package the `.zip` or `.tar` archive, apply these exclusion rules:

| Item | Reason for Exclusion |
| :--- | :--- |
| `node_modules/` | The target platform must install native binaries for its own operating system. |
| `.git/` | Prevents unnecessary archive size. |
| `dist/` | Prevents buildpack confusion between pre-built assets and server code. |
| Any basename beginning with `.env` (case-insensitive) | Prevents inclusion of local environment files and similarly named files. |
| `.vault-runtime.env` and filenames ending in `.vault-runtime.env` | Prevents inclusion of local vault runtime environment files. |
| Symbolic links | Prevents the copy of files or directories through links. |
| `vite.config.js` | Prevents the buildpack from classifying the project as a Vite frontend. |
| `index.html` | Prevents the buildpack from configuring static web routing. |
| `bun.lock` | Prevents `--frozen-lockfile` failures caused by pruned dependencies. |

> [!IMPORTANT]
> The modified `package.json` contains fewer dependencies than the original `bun.lock`. If the archive includes the lockfile, the platform runs `bun install --frozen-lockfile` and aborts. Excluding `bun.lock` forces a clean dependency resolution for backend modules only.

### 3.4 Packaging Command

Build the archive for this repository from the repository root with the existing packager:

```sh
bun scripts/build-cloudzyro-backend-zip.cjs
```

The script keeps the explicit backend input list and copies `package.backend.json` as `package.json`. It checks that the source root and the selected `api/`, `src/`, and `public/` roots are real directories. It checks that `package.backend.json` and `server.ts` are regular files, and that `tsconfig.json`, when present, is a regular file. It rejects symlinked roots or explicit files before staging. Recursive traversal skips symlinks and copies regular files only. It excludes every basename beginning with `.env` (case-insensitively), `.vault-runtime.env`, and filenames ending in `.vault-runtime.env`. It removes staging after successful packaging and after failures during staging or archive creation. Preflight failures occur before the script touches staging, so an existing stage stays unchanged.

Do not substitute a generic archive command that bypasses these checks. Inspect the archive by listing names and metadata only. Do not print or extract environment or credential contents. Filename inspection cannot detect secret data inside a benign-named regular file.

### 3.5 Runtime Environment Policy

The server reads the repository-root `.env` only when `NODE_ENV` is exactly `development`. A missing value, or any other value, does not enable `.env` loading. Existing process environment values, including empty strings, stay authoritative. The server never loads `.vault-runtime.env`. Production values must come from the host platform environment configuration. Local `.env` values do not enter the backend archive.

The root local development command `bun run start` sets `NODE_ENV=development` through `cross-env`. The backend manifest production start path is `bun run server` -> `bun server.ts`, and it does not set development mode. Set and verify `NODE_ENV=production` in each production runtime through authorized host process inspection. A dashboard setting alone does not prove the effective process environment. This repository guide does not verify the current live Cloudzyro value.

---

## 4. Deployment Procedure

Follow these steps to deploy to a PaaS:

1. **Create Container:** If an earlier deployment failed as a static site, delete the cached instance and create a new service.
2. **Upload Archive:** Send the sanitized archive to the deployment endpoint.
3. **Observe Build:**
   - The buildpack detects `package.json` without Vite indicators.
   - The buildpack selects the Bun runtime.
   - The platform executes `bun install` without frozen lockfile restrictions.
   - The platform runs the backend manifest `"start": "bun run server"`, which invokes `"server": "bun server.ts"`.
4. **Configure Environment:** Supply `SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` through the host platform environment settings. The service-role key must stay compatible with existing `key_version` 1 provider records. Do not rotate or replace it without authorization. If production holds `key_version` 2 provider records, the service also needs the matching `BOLU_ENCRYPTION_KEY`. Do not copy local `.env` values into the archive. Configure provider API keys only when the database provider pool holds no active connection. Never expose server credentials through frontend `VITE_*` variables. See the [Cloudzyro guide](./cloudzyro-deployment.md) for the repository-specific variable matrix. Verify the effective process environment through authorized host controls. Dashboard configuration alone does not prove what the running process receives.

---

## 5. Implementation for Virtual Private Servers (VPS) and Docker

For a raw virtual machine or container host, use the generated archive as the Docker build context. Extract the archive into an isolated temporary directory and add the Dockerfile there. Do not build from the unsanitized repository root. This keeps the archive environment-file and symlink checks in effect. Use a Dockerfile such as:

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

1. Copy the public backend URL (for example `https://bourxe-api.cloudzyro.app`).
2. Open the Vercel project settings for the frontend application.
3. Set the `VITE_API_URL` environment variable to the backend domain.
4. Redeploy the frontend on Vercel to apply the updated configuration.
