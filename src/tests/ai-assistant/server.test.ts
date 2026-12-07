import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initializeEnvironment, router, unquoteEnvValue, withCors } from '../../../server'
import {
  handleCreate as createProviderConnection,
  handleDiscover as discoverProviderModels,
  OPTIONS as providerOptions,
  GET as providerGet,
  POST as providerPost,
} from '../../../api/bolu-provider-config'
import {
  fetchWithRetry,
  isTransientNetworkError,
  isTransientResponseStatus,
} from '../../pages/settings/bolu-provider/api'

function canCreateSymlink(type: 'file' | 'directory'): boolean {
  const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), `bolu-symlink-probe-${type}-`))
  const target = path.join(probeDir, 'target')
  const link = path.join(probeDir, 'link')
  try {
    if (type === 'directory') {
      fs.mkdirSync(target)
      fs.symlinkSync(target, link, 'junction')
    } else {
      fs.writeFileSync(target, 'fixture-only')
      fs.symlinkSync(target, link, 'file')
    }
    return fs.lstatSync(link).isSymbolicLink()
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (['EPERM', 'EACCES', 'ENOTSUP', 'UNKNOWN'].includes(code ?? '')) return false
    throw error
  } finally {
    fs.rmSync(probeDir, { recursive: true, force: true })
  }
}

const supportsFileSymlinks = canCreateSymlink('file')
const supportsDirectorySymlinks = canCreateSymlink('directory')

function createCloudzyroFixture(root: string): void {
  fs.mkdirSync(path.join(root, 'api'), { recursive: true })
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.mkdirSync(path.join(root, 'public'), { recursive: true })
  fs.writeFileSync(path.join(root, 'package.backend.json'), JSON.stringify({ name: 'backend-fixture', dependencies: {} }))
  fs.writeFileSync(path.join(root, 'server.ts'), 'export {}')
  fs.writeFileSync(path.join(root, 'tsconfig.json'), '{}')
  fs.writeFileSync(path.join(root, 'api', 'bolu-chat.ts'), 'export {}')
  fs.writeFileSync(path.join(root, 'src', 'runtime.ts'), 'export {}')
  fs.writeFileSync(path.join(root, 'public', '_redirects'), '/* /index.html 200')
}

describe('server.ts — Bun HTTP Server Router & CORS', () => {
  it('auto-discovers and saves the first listed model when a new connection has no model', async () => {
    const originalFetch = globalThis.fetch
    const savedModels: string[] = []
    const postedModels: string[] = []
    let requestCount = 0

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requestCount++
      const url = String(input)
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'fixture-first-model' }, { id: 'fixture-second-model' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      assert.equal(url, 'https://1.1.1.1/v1/chat/completions')
      assert.equal(init?.method, 'POST')
      postedModels.push(JSON.parse(String(init?.body)).model)
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    try {
      const response = await createProviderConnection({} as never, 'fixture-user', {
        providerId: 'custom',
        name: 'Fixture connection',
        baseUrl: 'https://1.1.1.1/v1',
        protocol: 'openai',
        authScheme: 'bearer',
        apiKey: 'fixture-api-key',
        model: '',
      }, {
        listConnections: async () => [],
        deriveMasterKey: () => Buffer.alloc(32),
        createConnection: async (_client, input) => {
          savedModels.push(input.model)
          return { id: 'fixture-connection' } as never
        },
        audit: async () => {},
      })
      const payload = (await response.json()) as { ok: boolean; message: string }

      assert.equal(response.status, 200)
      assert.equal(requestCount, 2)
      assert.deepEqual(postedModels, ['fixture-first-model'])
      assert.deepEqual(savedModels, ['fixture-first-model'])
      assert.match(payload.message, /fixture-first-model/)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('does not save a new connection when the auto-selected model test fails', async () => {
    const originalFetch = globalThis.fetch
    const savedModels: string[] = []

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'fixture-model' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ error: { message: 'Fixture provider authorization failure.' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    try {
      const response = await createProviderConnection({} as never, 'fixture-user', {
        providerId: 'custom',
        name: 'Fixture connection',
        baseUrl: 'https://1.1.1.1/v1',
        protocol: 'openai',
        authScheme: 'bearer',
        apiKey: 'fixture-api-key',
        model: '',
      }, {
        listConnections: async () => [],
        deriveMasterKey: () => Buffer.alloc(32),
        createConnection: async (_client, input) => {
          savedModels.push(input.model)
          return { id: 'fixture-connection' } as never
        },
        audit: async () => {},
      })
      const payload = (await response.json()) as { error: string }

      assert.equal(response.status, 400)
      assert.match(payload.error, /Fixture provider authorization failure/)
      assert.deepEqual(savedModels, [])
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('provider model discovery requests the model list without an inline model identifier', async () => {
    const originalFetch = globalThis.fetch
    let requestedUrl = ''
    let requestedMethod = ''

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requestedUrl = String(input)
      requestedMethod = init?.method ?? 'GET'
      return new Response(JSON.stringify({ data: [{ id: 'fixture-model' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    try {
      const response = await discoverProviderModels({} as never, {
        providerId: 'custom',
        baseUrl: 'https://1.1.1.1/v1',
        protocol: 'openai',
        authScheme: 'bearer',
        apiKey: 'fixture-api-key',
        model: '',
      })
      const payload = (await response.json()) as {
        ok: boolean
        models: Array<{ id: string }>
        diagnostics: { message: string }
      }

      assert.equal(response.status, 200)
      assert.equal(requestedUrl, 'https://1.1.1.1/v1/models')
      assert.equal(requestedMethod, 'GET')
      assert.equal(payload.ok, true)
      assert.deepEqual(payload.models.map((model) => model.id), ['fixture-model'])
      assert.doesNotMatch(payload.diagnostics.message, /model identifier required/i)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('handles OPTIONS preflight with 204 and universal CORS headers', async () => {
    const req = new Request('http://localhost:8080/api/bolu-chat', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://bigdrops-app.vercel.app',
      },
    })

    const res = await router(req)
    assert.equal(res.status, 204)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://bigdrops-app.vercel.app')
    assert.equal(res.headers.get('Access-Control-Allow-Credentials'), 'true')
    assert.ok(res.headers.get('Access-Control-Allow-Methods')?.includes('POST'))
    assert.ok(res.headers.get('Access-Control-Allow-Headers')?.includes('Authorization'))
    assert.equal(res.headers.get('Access-Control-Max-Age'), '86400')
  })

  it('permits Capacitor Android origins (http://localhost, https://localhost, capacitor://localhost)', async () => {
    const capacitorOrigins = ['http://localhost', 'https://localhost', 'capacitor://localhost']

    for (const origin of capacitorOrigins) {
      // Test OPTIONS preflight on bolu-provider-config
      const preflightReq = new Request('http://localhost:8080/api/bolu-provider-config', {
        method: 'OPTIONS',
        headers: { origin },
      })
      const preflightRes = await router(preflightReq)
      assert.equal(preflightRes.status, 204)
      assert.equal(preflightRes.headers.get('Access-Control-Allow-Origin'), origin)
      assert.equal(preflightRes.headers.get('Access-Control-Allow-Credentials'), 'true')

      // Test GET on bolu-provider-config with origin header (unauthorized -> 401 with CORS)
      const getReq = new Request('http://localhost:8080/api/bolu-provider-config', {
        method: 'GET',
        headers: { origin },
      })
      const getRes = await router(getReq)
      assert.equal(getRes.headers.get('Access-Control-Allow-Origin'), origin)
      assert.equal(getRes.headers.get('Access-Control-Allow-Credentials'), 'true')
    }
  })

  it('serves health check endpoints on /, /health, and /api/health with 200 ok', async () => {
    for (const path of ['/', '/health', '/api/health']) {
      const req = new Request(`http://localhost:8080${path}`, {
        method: 'GET',
        headers: { origin: 'http://localhost:3000' },
      })

      const res = await router(req)
      assert.equal(res.status, 200)
      assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'http://localhost:3000')

      const body = (await res.json()) as { status: string; service: string; uptime: number; timestamp: string }
      assert.equal(body.status, 'ok')
      assert.equal(body.service, 'bouxre-ai-backend')
      assert.equal(typeof body.uptime, 'number')
      assert.equal(typeof body.timestamp, 'string')
    }
  })

  it('returns 404 for unknown routes with CORS headers', async () => {
    const req = new Request('http://localhost:8080/api/unknown-endpoint', {
      method: 'GET',
      headers: { origin: 'https://bouxre.com' },
    })

    const res = await router(req)
    assert.equal(res.status, 404)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://bouxre.com')

    const body = (await res.json()) as { error: string; path: string }
    assert.equal(body.error, 'Not Found')
    assert.equal(body.path, '/api/unknown-endpoint')
  })

  it('returns 405 Method Not Allowed for disallowed HTTP methods on API routes', async () => {
    const chatGet = new Request('http://localhost:8080/api/bolu-chat', {
      method: 'GET',
    })
    const chatRes = await router(chatGet)
    assert.equal(chatRes.status, 405)

    const providerDelete = new Request('http://localhost:8080/api/bolu-provider-config', {
      method: 'DELETE',
    })
    const providerRes = await router(providerDelete)
    assert.equal(providerRes.status, 405)

    const usagePost = new Request('http://localhost:8080/api/ai-usage', {
      method: 'POST',
    })
    const usageRes = await router(usagePost)
    assert.equal(usageRes.status, 405)

    const saveGet = new Request('http://localhost:8080/api/bolu-save', {
      method: 'GET',
    })
    const saveRes = await router(saveGet)
    assert.equal(saveRes.status, 405)
  })

  it('routes POST /api/bolu-save and returns 401 when unauthorized', async () => {
    const saveReq = new Request('http://localhost:8080/api/bolu-save', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        origin: 'https://bigdrops-app.vercel.app',
      },
      body: JSON.stringify({ proposal: { opId: 'test-123', status: 'approved_pending_save' } }),
    })
    const saveRes = await router(saveReq)
    assert.equal(saveRes.status, 401)
    assert.equal(saveRes.headers.get('Access-Control-Allow-Origin'), 'https://bigdrops-app.vercel.app')
    const body = (await saveRes.json()) as { error: string; code: string }
    assert.equal(body.code, 'unauthorized')
  })

  it('withCors injects CORS headers while preserving status and body', async () => {
    const originalRes = new Response(JSON.stringify({ test: true }), {
      status: 201,
      headers: { 'X-Custom-Header': 'foobar' },
    })

    const req = new Request('http://localhost:8080/test', {
      headers: { origin: 'https://test.client.com' },
    })

    const wrapped = withCors(originalRes, req)
    assert.equal(wrapped.status, 201)
    assert.equal(wrapped.headers.get('X-Custom-Header'), 'foobar')
    assert.equal(wrapped.headers.get('Access-Control-Allow-Origin'), 'https://test.client.com')
    assert.ok(wrapped.headers.get('Access-Control-Expose-Headers')?.includes('X-Bolu-Source'))

    const body = (await wrapped.json()) as { test: boolean }
    assert.equal(body.test, true)
  })

  it('api/bolu-provider-config direct handlers return CORS headers for Capacitor Android origins', async () => {
    const origins = ['http://localhost', 'https://localhost', 'capacitor://localhost']

    for (const origin of origins) {
      // Direct OPTIONS preflight
      const optReq = new Request('http://localhost:8080/api/bolu-provider-config', {
        method: 'OPTIONS',
        headers: { origin },
      })
      const optRes = await providerOptions(optReq)
      assert.equal(optRes.status, 204)
      assert.equal(optRes.headers.get('Access-Control-Allow-Origin'), origin)
      assert.equal(optRes.headers.get('Access-Control-Allow-Credentials'), 'true')
      assert.ok(optRes.headers.get('Access-Control-Allow-Headers')?.includes('Authorization'))
      assert.ok(optRes.headers.get('Access-Control-Allow-Headers')?.includes('Content-Type'))

      // Direct GET (unauthenticated -> 401 with CORS)
      const getReq = new Request('http://localhost:8080/api/bolu-provider-config', {
        method: 'GET',
        headers: { origin },
      })
      const getRes = await providerGet(getReq)
      assert.equal(getRes.status, 401)
      assert.equal(getRes.headers.get('Access-Control-Allow-Origin'), origin)
      assert.equal(getRes.headers.get('Access-Control-Allow-Credentials'), 'true')

      // Direct POST (unauthenticated -> 401 with CORS)
      const postReq = new Request('http://localhost:8080/api/bolu-provider-config', {
        method: 'POST',
        headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create' }),
      })
      const postRes = await providerPost(postReq)
      assert.equal(postRes.status, 401)
      assert.equal(postRes.headers.get('Access-Control-Allow-Origin'), origin)
      assert.equal(postRes.headers.get('Access-Control-Allow-Credentials'), 'true')
    }
  })

  it('fetchWithRetry retries on transient network errors and succeeds on subsequent attempt', async () => {
    let callCount = 0
    const originalFetch = globalThis.fetch

    globalThis.fetch = (async () => {
      callCount++
      if (callCount < 3) {
        throw new TypeError('Failed to fetch')
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }) as typeof fetch

    try {
      const res = await fetchWithRetry(
        'https://bourxe-api.cloudzyro.app/api/bolu-provider-config',
        {},
        {
          timeoutMs: 2000,
          maxRetries: 3,
          retryDelays: [10, 20, 30],
        },
      )
      assert.equal(res.status, 200)
      assert.equal(callCount, 3)
      const data = (await res.json()) as { ok: boolean }
      assert.equal(data.ok, true)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('fetchWithRetry retries on serverless cold-start HTTP 503 and returns success', async () => {
    let callCount = 0
    const originalFetch = globalThis.fetch

    globalThis.fetch = (async () => {
      callCount++
      if (callCount === 1) {
        return new Response(JSON.stringify({ error: 'Service Unavailable' }), { status: 503 })
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
    }) as typeof fetch

    try {
      const res = await fetchWithRetry(
        'https://bourxe-api.cloudzyro.app/api/bolu-provider-config',
        {},
        {
          timeoutMs: 2000,
          maxRetries: 3,
          retryDelays: [10, 20],
        },
      )
      assert.equal(res.status, 200)
      assert.equal(callCount, 2)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('isTransientNetworkError correctly classifies errors', () => {
    assert.equal(isTransientNetworkError(new TypeError('Failed to fetch')), true)
    assert.equal(isTransientNetworkError(new Error('NetworkError when attempting to fetch resource.')), true)
    assert.equal(isTransientNetworkError(new DOMException('The operation timed out.', 'TimeoutError')), true)
    assert.equal(isTransientNetworkError(new DOMException('The user aborted a request.', 'AbortError')), true)
    assert.equal(isTransientNetworkError(new Error('Connection timed out')), true)
    assert.equal(isTransientNetworkError(new Error('Invalid token')), false)
  })

  it('isTransientResponseStatus identifies cold-start gateway errors', () => {
    assert.equal(isTransientResponseStatus(502), true)
    assert.equal(isTransientResponseStatus(503), true)
    assert.equal(isTransientResponseStatus(504), true)
    assert.equal(isTransientResponseStatus(200), false)
    assert.equal(isTransientResponseStatus(401), false)
    assert.equal(isTransientResponseStatus(404), false)
  })
})

describe('Cloudzyro Security Hardening — Environment, Health & Packaging', () => {
  it('returns only generic liveness information from public health endpoints', async () => {
    for (const route of ['/', '/health', '/api/health']) {
      const res = await router(new Request(`http://localhost:3000${route}`, { method: 'GET' }))
      assert.equal(res.status, 200)
      const body = (await res.json()) as Record<string, unknown>

      assert.equal(body.status, 'ok')
      assert.equal(body.service, 'bouxre-ai-backend')
      assert.equal(typeof body.uptime, 'number')
      assert.equal(typeof body.timestamp, 'string')
      assert.deepEqual(Object.keys(body).sort(), ['service', 'status', 'timestamp', 'uptime'])
    }
  })

  it('loads .env for exact NODE_ENV=development without overwriting provided values', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bolu-env-dev-'))
    try {
      fs.writeFileSync(path.join(tmpDir, '.env'), 'DEV_ONLY="local-value"\nALREADY_SET=from-file\nEMPTY_BUT_SET=from-file\n')
      fs.mkdirSync(path.join(tmpDir, 'src', 'lib', 'ai-assistant'), { recursive: true })
      fs.writeFileSync(
        path.join(tmpDir, 'src', 'lib', 'ai-assistant', '.vault-runtime.env'),
        'VAULT_ONLY=must-not-load\nDEV_ONLY=vault-override\n',
      )

      const devEnv: Record<string, string | undefined> = {
        NODE_ENV: 'development',
        ALREADY_SET: 'platform-wins',
        EMPTY_BUT_SET: '',
      }
      initializeEnvironment({ env: devEnv, cwd: tmpDir })

      assert.equal(devEnv.DEV_ONLY, 'local-value')
      assert.equal(devEnv.ALREADY_SET, 'platform-wins')
      assert.equal(devEnv.EMPTY_BUT_SET, '')
      assert.equal(devEnv.VAULT_ONLY, undefined)
      assert.equal(unquoteEnvValue(" 'quoted-local-value' "), 'quoted-local-value')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('does not load .env for exact NODE_ENV=production', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bolu-env-prod-'))
    try {
      fs.writeFileSync(path.join(tmpDir, '.env'), 'LOCAL_ONLY=fixture-value\n')
      fs.mkdirSync(path.join(tmpDir, 'src', 'lib', 'ai-assistant'), { recursive: true })
      fs.writeFileSync(
        path.join(tmpDir, 'src', 'lib', 'ai-assistant', '.vault-runtime.env'),
        'VAULT_ONLY=fixture-value\n',
      )

      const prodEnv: Record<string, string | undefined> = { NODE_ENV: 'production' }
      initializeEnvironment({ env: prodEnv, cwd: tmpDir })

      assert.equal(prodEnv.LOCAL_ONLY, undefined)
      assert.equal(prodEnv.VAULT_ONLY, undefined)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('does not load .env when NODE_ENV is missing, empty, malformed, or differently cased', () => {
    const markers: Array<string | undefined> = [
      undefined,
      '',
      'Production',
      ' production ',
      'prod',
      'Development',
      'development ',
      '"production"',
    ]

    for (const marker of markers) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bolu-env-fail-closed-'))
      try {
        fs.writeFileSync(path.join(tmpDir, '.env'), 'LOCAL_ONLY=fixture-value\nNODE_ENV=production\n')
        fs.mkdirSync(path.join(tmpDir, 'src', 'lib', 'ai-assistant'), { recursive: true })
        fs.writeFileSync(
          path.join(tmpDir, 'src', 'lib', 'ai-assistant', '.vault-runtime.env'),
          'VAULT_ONLY=fixture-value\n',
        )

        const env: Record<string, string | undefined> = {}
        if (marker !== undefined) env.NODE_ENV = marker
        initializeEnvironment({ env, cwd: tmpDir })

        assert.equal(env.LOCAL_ONLY, undefined, `Unexpected .env load for NODE_ENV=${String(marker)}`)
        assert.equal(env.VAULT_ONLY, undefined)
        assert.equal(env.NODE_ENV, marker)
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      }
    }
  })

  it('packaging excludes every .env prefix, preserves regular backend files, and cleans staging', () => {
    const pkgScript = require('../../../scripts/build-cloudzyro-backend-zip.cjs') as {
      buildCloudzyroBackendZip: (opts?: Record<string, unknown>) => { zipPath: string; stageDir: string; size: number }
      isForbiddenEnvFile: (name: string) => boolean
    }

    for (const name of [
      '.env', '.env.local', '.env.production', '.envfoo', '.envrc', '.ENV', '.ENV.local',
      '.vault-runtime.env', 'nested.vault-runtime.env',
    ]) {
      assert.equal(pkgScript.isForbiddenEnvFile(name), true, `${name} must be excluded`)
    }
    assert.equal(pkgScript.isForbiddenEnvFile('vite-env.d.ts'), false)

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bolu-pkg-test-'))
    const backendManifest = {
      name: 'backend-fixture',
      version: '1.0.0',
      dependencies: { '@supabase/supabase-js': '2.0.0' },
      devDependencies: { 'cross-env': '1.0.0' },
    }
    try {
      const sourceRoot = path.join(tmpRoot, 'source')
      fs.mkdirSync(path.join(sourceRoot, 'api'), { recursive: true })
      fs.mkdirSync(path.join(sourceRoot, 'src', 'lib', 'ai-assistant'), { recursive: true })
      fs.mkdirSync(path.join(sourceRoot, 'public'), { recursive: true })
      fs.writeFileSync(path.join(sourceRoot, 'package.backend.json'), JSON.stringify(backendManifest))
      fs.writeFileSync(path.join(sourceRoot, 'server.ts'), 'export {}')
      fs.writeFileSync(path.join(sourceRoot, 'tsconfig.json'), '{}')
      fs.writeFileSync(path.join(sourceRoot, 'api', 'bolu-chat.ts'), 'export {}')
      fs.writeFileSync(path.join(sourceRoot, '.env'), 'fixture=value')
      for (const [index, name] of ['.env', '.env.local', '.env.production', '.envfoo', '.envrc', '.ENV', '.ENV.local'].entries()) {
        const targetDir = index % 2 === 0 ? path.join(sourceRoot, 'api') : path.join(sourceRoot, 'src')
        fs.writeFileSync(path.join(targetDir, name), 'fixture=value')
      }
      fs.writeFileSync(path.join(sourceRoot, 'src', 'lib', 'ai-assistant', '.vault-runtime.env'), 'fixture=value')
      fs.writeFileSync(path.join(sourceRoot, 'src', 'lib', 'ai-assistant', 'connection-vault.ts'), 'export {}')
      fs.writeFileSync(path.join(sourceRoot, 'public', 'index.html'), '<html></html>')
      const stageDir = path.join(tmpRoot, 'cloudzyro-stage')
      const zipPath = path.join(tmpRoot, 'cloudzyro-server-only.zip')
      const stagedFiles: string[] = []
      let stagedManifest: unknown

      const collectFiles = (dir: string, base: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const rel = base ? `${base}/${entry.name}` : entry.name
          if (entry.isDirectory()) {
            collectFiles(path.join(dir, entry.name), rel)
          } else {
            stagedFiles.push(rel)
            if (rel === 'package.json') {
              stagedManifest = JSON.parse(fs.readFileSync(path.join(dir, entry.name), 'utf8'))
            }
          }
        }
      }

      // 1. Success path: verify staged contents have zero .env* files and staging is removed
      const result = pkgScript.buildCloudzyroBackendZip({
        tempDir: tmpRoot,
        sourceRoot,
        stageDir,
        zipPath,
        archiveRunner: (targetZip: string, sourceStage: string) => {
          collectFiles(sourceStage, '')
          fs.writeFileSync(targetZip, 'stub-zip-payload')
        },
      })
      assert.ok(result.size > 0)
      assert.equal(fs.existsSync(stageDir), false, 'Staging directory must be deleted after success')

      const forbiddenEntries = stagedFiles.filter(
        (entry) =>
          /(^|\/)\.env/i.test(entry) || entry.toLowerCase().includes('.vault-runtime.env'),
      )
      assert.deepEqual(forbiddenEntries, [], `Staged archive must not contain env files: ${forbiddenEntries.join(', ')}`)
      assert.ok(stagedFiles.includes('package.json'))
      assert.ok(stagedFiles.includes('server.ts'))
      assert.ok(stagedFiles.includes('api/bolu-chat.ts'))
      assert.ok(stagedFiles.includes('src/lib/ai-assistant/connection-vault.ts'))
      assert.ok(stagedFiles.includes('public/index.html'))
      assert.deepEqual(stagedManifest, backendManifest)

      // 2. Failure path: simulated archive error preserves original error and removes staging
      const failStageDir = path.join(tmpRoot, 'cloudzyro-stage-fail')
      const failZipPath = path.join(tmpRoot, 'fail.zip')
      assert.throws(
        () =>
          pkgScript.buildCloudzyroBackendZip({
            tempDir: tmpRoot,
            sourceRoot,
            stageDir: failStageDir,
            zipPath: failZipPath,
            archiveRunner: () => {
              throw new Error('simulated tar failure')
            },
          }),
        /simulated tar failure/,
      )
      assert.equal(fs.existsSync(failStageDir), false, 'Staging directory must be deleted after failure')
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it(
    'rejects symlinked api, src, and public source roots before staging',
    { skip: !supportsDirectorySymlinks && 'Host does not permit actual directory symlink creation' },
    () => {
      const pkgScript = require('../../../scripts/build-cloudzyro-backend-zip.cjs') as {
        buildCloudzyroBackendZip: (opts?: Record<string, unknown>) => unknown
      }
      for (const rootName of ['api', 'src', 'public']) {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), `bolu-pkg-${rootName}-root-link-`))
        try {
          const sourceRoot = path.join(tmpRoot, 'source')
          const outsideRoot = path.join(tmpRoot, 'outside')
          createCloudzyroFixture(sourceRoot)
          fs.mkdirSync(outsideRoot)
          fs.writeFileSync(path.join(outsideRoot, 'external.txt'), 'fixture-only')
          const selectedRoot = path.join(sourceRoot, rootName)
          fs.rmSync(selectedRoot, { recursive: true, force: true })
          fs.symlinkSync(outsideRoot, selectedRoot, 'junction')
          const stageDir = path.join(tmpRoot, 'stage')
          const zipPath = path.join(tmpRoot, 'archive.zip')

          assert.throws(
            () => pkgScript.buildCloudzyroBackendZip({ sourceRoot, stageDir, zipPath }),
            new RegExp(`Unsafe packaging directory: ${rootName}`),
          )
          assert.equal(fs.existsSync(path.join(stageDir, rootName, 'external.txt')), false)
          assert.equal(fs.existsSync(stageDir), false)
          assert.equal(fs.existsSync(zipPath), false)
        } finally {
          fs.rmSync(tmpRoot, { recursive: true, force: true })
        }
      }
    },
  )

  it(
    'rejects symlinked explicitly copied root files before staging',
    { skip: !supportsFileSymlinks && 'Host does not permit actual file symlink creation' },
    () => {
      const pkgScript = require('../../../scripts/build-cloudzyro-backend-zip.cjs') as {
        buildCloudzyroBackendZip: (opts?: Record<string, unknown>) => unknown
      }
      for (const fileName of ['package.backend.json', 'server.ts', 'tsconfig.json']) {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bolu-pkg-root-file-link-'))
        try {
          const sourceRoot = path.join(tmpRoot, 'source')
          createCloudzyroFixture(sourceRoot)
          const externalFile = path.join(tmpRoot, 'external-secret-fixture.txt')
          fs.writeFileSync(externalFile, 'fixture-only')
          fs.rmSync(path.join(sourceRoot, fileName))
          fs.symlinkSync(externalFile, path.join(sourceRoot, fileName), 'file')
          const stageDir = path.join(tmpRoot, 'stage')
          const zipPath = path.join(tmpRoot, 'archive.zip')

          assert.throws(
            () => pkgScript.buildCloudzyroBackendZip({ sourceRoot, stageDir, zipPath }),
            new RegExp(`Unsafe packaging file: ${fileName}`),
          )
          assert.equal(fs.existsSync(stageDir), false)
          assert.equal(fs.existsSync(zipPath), false)
        } finally {
          fs.rmSync(tmpRoot, { recursive: true, force: true })
        }
      }
    },
  )

  it('does not follow benign-named symlinks to environment files inside or outside source', {
    skip: !supportsFileSymlinks && 'Host does not permit actual file symlink creation',
  }, () => {
    const pkgScript = require('../../../scripts/build-cloudzyro-backend-zip.cjs') as {
      copyDir: (source: string, destination: string) => void
    }
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bolu-pkg-symlink-'))
    try {
      const sourceRoot = path.join(tmpRoot, 'source')
      fs.mkdirSync(sourceRoot, { recursive: true })
      const destination = path.join(tmpRoot, 'staged')
      fs.writeFileSync(path.join(sourceRoot, 'regular.ts'), 'export {}')
      const inTreeEnv = path.join(sourceRoot, '.env.local')
      const outsideEnv = path.join(tmpRoot, '.env.outside')
      fs.writeFileSync(inTreeEnv, 'fixture=value')
      fs.writeFileSync(outsideEnv, 'fixture=value')
      const inTreeLink = path.join(sourceRoot, 'settings.txt')
      const outsideLink = path.join(sourceRoot, 'external-settings.txt')
      fs.symlinkSync(inTreeEnv, inTreeLink, 'file')
      fs.symlinkSync(outsideEnv, outsideLink, 'file')
      pkgScript.copyDir(sourceRoot, destination)

      assert.equal(fs.existsSync(path.join(destination, 'regular.ts')), true)
      assert.equal(fs.existsSync(path.join(destination, 'settings.txt')), false)
      assert.equal(fs.existsSync(path.join(destination, 'external-settings.txt')), false)
      assert.equal(fs.existsSync(path.join(destination, '.env.local')), false)
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true })
    }
  })
})
