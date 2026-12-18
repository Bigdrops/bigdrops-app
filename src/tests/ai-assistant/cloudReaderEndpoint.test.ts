/**
 * api/bolu-parse.ts — Cloud Reader endpoint contract with mocked Supabase and
 * LlamaCloud SDK. Covers auth, missing key, MIME/size limits, tenant check,
 * happy-path Markdown/HTML tables, cleanup, buffer wiping, structured error
 * classification, in-memory 402 credit circuit breaker, and no secret or
 * document-text leakage.
 */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test'

let authUser: { id: string } | null = { id: 'user-1' }
let member = true
let entity: { id: string; workspace_id: string } | null = { id: 'tenant-1', workspace_id: 'ws-1' }
let parsedMarkdown = ''
let failParse: Error | null = null
let uploadedBuffer: Uint8Array | null = null
let uploadedTier = ''
let uploadedApiKey = ''
let sdkConfig: { apiKey: string; maxRetries?: number; timeout?: number } | null = null
let parseCreateParams: Record<string, unknown> | null = null
let toFileCalls = 0
let throwOnCancel = false
let throwOnDelete = false
let throwOnFileDelete = false
const deletedJobs: string[] = []
const deletedFiles: string[] = []
const cancelledJobs: string[] = []
const polledJobs: Array<{ jobId: string; query: unknown; options: unknown }> = []

function httpError(status: number, message: string): Error {
  return Object.assign(new Error(message), { status })
}

function creditError(): Error {
  return httpError(402, "You've exceeded the maximum number of credits for your plan")
}

mock.module('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getUser: async () =>
        authUser
          ? { data: { user: authUser }, error: null }
          : { data: { user: null }, error: new Error('invalid session') },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: entity }),
        }),
      }),
    }),
    rpc: async () => ({ data: member }),
  }),
}))

mock.module('@llamaindex/llama-cloud', () => ({
  toFile: async (buffer: Uint8Array, name: string, options: { type: string }) => {
    toFileCalls += 1
    uploadedBuffer = buffer
    return { buffer, name, options }
  },
  LlamaCloud: class {
    constructor(config: { apiKey: string; maxRetries?: number; timeout?: number }) {
      uploadedApiKey = config.apiKey
      sdkConfig = { ...config }
    }
    files = {
      create: async () => ({ id: 'file-123' }),
      delete: async (id: string) => {
        deletedFiles.push(id)
        if (throwOnFileDelete) throw new Error('file cleanup failed')
      },
    }
    parsing = {
      create: async (params: { tier: string }) => {
        uploadedTier = params.tier
        parseCreateParams = params as Record<string, unknown>
        return { id: 'job-123' }
      },
      waitForCompletion: async (jobId: string, query: unknown, options: unknown) => {
        polledJobs.push({ jobId, query, options })
        if (failParse) throw failParse
        return { markdown: { pages: [{ success: true, markdown: parsedMarkdown }] } }
      },
      cancel: async (id: string) => {
        cancelledJobs.push(id)
        if (throwOnCancel) throw new Error('cancel cleanup failed')
      },
      delete: async (id: string) => {
        deletedJobs.push(id)
        if (throwOnDelete) throw new Error('job cleanup failed')
      },
    }
  },
}))

const { POST } = await import('../../../api/bolu-parse')
const {
  CLOUD_READER_MAX_BYTES,
  classifyLlamaParseError,
  getCloudReaderPausedUntil,
  resetCloudReaderCircuitState,
  resolveCloudReaderCooldownMs,
  resolveCloudReaderMaxPages,
  resolveCloudReaderTier,
  resolveCloudReaderVersion,
} = await import('../../../api/_lib/llamaParse')

const originalKey = process.env.LLAMA_CLOUD_API_KEY
const originalTier = process.env.LLAMA_CLOUD_TIER
const originalMaxPages = process.env.LLAMA_CLOUD_MAX_PAGES
const originalCooldown = process.env.LLAMA_CLOUD_COOLDOWN_MS
const originalVersion = process.env.LLAMA_CLOUD_VERSION

const FAKE_SECRET = 'llama-secret-test-value'

function buildRequest(options: {
  file?: { name: string; type: string; content?: string; size?: number }
  tenantId?: string
  auth?: string | null
} = {}): Request {
  const form = new FormData()
  if (options.file) {
    const bytes = new TextEncoder().encode(options.file.content ?? '%PDF-1.4 synthetic')
    const payload =
      options.file.size && options.file.size > bytes.byteLength
        ? (() => {
            const padded = new Uint8Array(options.file.size)
            padded.set(bytes)
            return padded
          })()
        : bytes
    form.append('file', new File([payload], options.file.name, { type: options.file.type }))
  }
  if (options.tenantId) form.append('tenantId', options.tenantId)
  const headers: Record<string, string> = {}
  if (options.auth !== null) headers.Authorization = options.auth ?? 'Bearer good-token'
  return new Request('http://localhost/api/bolu-parse', { method: 'POST', headers, body: form })
}

function sigkillLogs(): { logs: string[]; restore: () => void } {
  const logs: string[] = []
  const originalError = console.error
  console.error = ((...args: unknown[]) => {
    logs.push(args.map(String).join(' '))
  }) as typeof console.error
  return { logs, restore: () => { console.error = originalError } }
}

beforeEach(() => {
  authUser = { id: 'user-1' }
  member = true
  entity = { id: 'tenant-1', workspace_id: 'ws-1' }
  parsedMarkdown = ''
  failParse = null
  uploadedBuffer = null
  uploadedTier = ''
  uploadedApiKey = ''
  sdkConfig = null
  parseCreateParams = null
  toFileCalls = 0
  throwOnCancel = false
  throwOnDelete = false
  throwOnFileDelete = false
  deletedJobs.length = 0
  deletedFiles.length = 0
  cancelledJobs.length = 0
  polledJobs.length = 0
  resetCloudReaderCircuitState()
  process.env.LLAMA_CLOUD_API_KEY = FAKE_SECRET
  delete process.env.LLAMA_CLOUD_TIER
  delete process.env.LLAMA_CLOUD_MAX_PAGES
  delete process.env.LLAMA_CLOUD_COOLDOWN_MS
  delete process.env.LLAMA_CLOUD_VERSION
})

afterAll(() => {
  resetCloudReaderCircuitState()
  if (originalKey === undefined) delete process.env.LLAMA_CLOUD_API_KEY
  else process.env.LLAMA_CLOUD_API_KEY = originalKey
  if (originalTier === undefined) delete process.env.LLAMA_CLOUD_TIER
  else process.env.LLAMA_CLOUD_TIER = originalTier
  if (originalMaxPages === undefined) delete process.env.LLAMA_CLOUD_MAX_PAGES
  else process.env.LLAMA_CLOUD_MAX_PAGES = originalMaxPages
  if (originalCooldown === undefined) delete process.env.LLAMA_CLOUD_COOLDOWN_MS
  else process.env.LLAMA_CLOUD_COOLDOWN_MS = originalCooldown
  if (originalVersion === undefined) delete process.env.LLAMA_CLOUD_VERSION
  else process.env.LLAMA_CLOUD_VERSION = originalVersion
})

describe('api/bolu-parse.ts', () => {
  it('returns structured 503 cloud_reader_unconfigured when the server key is missing', async () => {
    delete process.env.LLAMA_CLOUD_API_KEY
    const response = await POST(
      buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }),
    )
    expect(response.status).toBe(503)
    const text = await response.text()
    expect(JSON.parse(text)).toEqual({
      error: 'cloud_reader_unconfigured',
      retryable: false,
      fallbackToIndra: true,
    })
    expect(text).not.toContain('LLAMA_CLOUD_API_KEY')
    expect(text).not.toContain('process.env')
    expect(toFileCalls).toBe(0)
  })

  it('rejects unauthenticated and invalid sessions before touching the key', async () => {
    delete process.env.LLAMA_CLOUD_API_KEY
    const noAuth = await POST(
      buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' }, auth: null }),
    )
    expect(noAuth.status).toBe(401)

    authUser = null
    const invalid = await POST(
      buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }),
    )
    expect(invalid.status).toBe(401)
    expect(((await invalid.json()) as { error: string }).error).toBe('Sign in to use Bolu.')
  })

  it('rejects unsupported MIME types with 415 and oversized files with 413', async () => {
    const unsupported = await POST(
      buildRequest({ file: { name: 'notes.txt', type: 'text/plain' } }),
    )
    expect(unsupported.status).toBe(415)
    expect(((await unsupported.json()) as { code?: string }).code).toBe('unsupported_media_type')

    const oversized = await POST(
      buildRequest({
        file: {
          name: 'big.pdf',
          type: 'application/pdf',
          size: CLOUD_READER_MAX_BYTES + 1,
        },
      }),
    )
    expect(oversized.status).toBe(413)
    expect(((await oversized.json()) as { code?: string }).code).toBe('payload_too_large')
    expect(uploadedBuffer).toBeNull()
  })

  it('rejects a tenant the user cannot access with 403', async () => {
    member = false
    const response = await POST(
      buildRequest({
        file: { name: 'a.pdf', type: 'application/pdf' },
        tenantId: 'tenant-1',
      }),
    )
    expect(response.status).toBe(403)
    expect(((await response.json()) as { code?: string }).code).toBe('tenant_forbidden')
    expect(uploadedBuffer).toBeNull()
  })

  it('returns markdown and htmlTables, wipes the buffer, deletes remote job/file, and leaks nothing', async () => {
    const table = '<table><tr><th>SL</th><th>Description</th></tr><tr><td>1</td><td>Item</td></tr></table>'
    parsedMarkdown = `Intro\n${table}\n| SL | Description |\n| --- | --- |\n| 1 | Item |`
    const { logs, restore } = sigkillLogs()

    try {
      const response = await POST(
        buildRequest({
          file: { name: 'quote.pdf', type: 'application/pdf', content: '%PDF synthetic bytes' },
          tenantId: 'tenant-1',
        }),
      )
      expect(response.status).toBe(200)
      const text = await response.text()
      const body = JSON.parse(text) as {
        markdown: string
        htmlTables: string[]
        pages: number
        tier: string
      }
      expect(body).toEqual({
        markdown: parsedMarkdown,
        htmlTables: [table],
        pages: 1,
        tier: 'cost_effective',
      })
      expect(text).not.toContain(FAKE_SECRET)
      expect(logs.join('\n')).not.toContain(FAKE_SECRET)
      expect(uploadedApiKey).toBe(FAKE_SECRET)
      expect(sdkConfig).toEqual({ apiKey: FAKE_SECRET, maxRetries: 1, timeout: 30_000 })
      expect(uploadedTier).toBe('cost_effective')
      expect(parseCreateParams).toMatchObject({
        file_id: 'file-123',
        tier: 'cost_effective',
        version: 'latest',
        output_options: {
          markdown: {
            tables: { output_tables_as_markdown: true, merge_continued_tables: true },
          },
        },
        page_ranges: { max_pages: 20 },
      })
      expect(polledJobs[0].jobId).toBe('job-123')
      expect(polledJobs[0].query).toEqual({ expand: ['markdown'] })
      expect((polledJobs[0].options as { timeout?: number }).timeout).toBe(120)
      expect(cancelledJobs).toEqual([])
      expect(deletedJobs).toContain('job-123')
      expect(deletedFiles).toContain('file-123')
      expect(uploadedBuffer).not.toBeNull()
      expect(uploadedBuffer!.every((byte) => byte === 0)).toBe(true)
    } finally {
      restore()
    }
  })

  it('returns structured 502 without logging document text or secrets when the provider fails', async () => {
    failParse = httpError(400, 'provider boom with sensitive detail')
    const { logs, restore } = sigkillLogs()

    try {
      const response = await POST(
        buildRequest({
          file: {
            name: 'quote.pdf',
            type: 'application/pdf',
            content: 'SECRET-CLIENT-DOCUMENT-TEXT',
          },
        }),
      )
      expect(response.status).toBe(502)
      const text = await response.text()
      expect(JSON.parse(text)).toEqual({
        error: 'cloud_reader_failed',
        retryable: false,
        fallbackToIndra: true,
      })
      expect(text).not.toContain(FAKE_SECRET)
      const allLogs = logs.join('\n')
      expect(allLogs).not.toContain(FAKE_SECRET)
      expect(allLogs).not.toContain('SECRET-CLIENT-DOCUMENT-TEXT')
      expect(allLogs).not.toContain('provider boom')
      expect(cancelledJobs).toContain('job-123')
      expect(deletedJobs).toContain('job-123')
      expect(deletedFiles).toContain('file-123')
      expect(uploadedBuffer!.every((byte) => byte === 0)).toBe(true)
    } finally {
      restore()
    }
  })

  it('keeps cleanup failures from masking the primary error', async () => {
    failParse = httpError(400, 'primary provider failure')
    throwOnCancel = true
    throwOnDelete = true
    throwOnFileDelete = true

    const response = await POST(buildRequest({ file: { name: 'quote.pdf', type: 'application/pdf' } }))
    expect(response.status).toBe(502)
    expect(((await response.json()) as { error: string }).error).toBe('cloud_reader_failed')
    expect(cancelledJobs).toContain('job-123')
    expect(deletedJobs).toContain('job-123')
    expect(deletedFiles).toContain('file-123')
    expect(uploadedBuffer!.every((byte) => byte === 0)).toBe(true)
  })

  it('trips a 402 credit cooldown that short-circuits later calls without the SDK', async () => {
    failParse = creditError()
    const first = await POST(buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }))
    expect(first.status).toBe(402)
    const firstBody = (await first.json()) as {
      error: string
      retryable: boolean
      fallbackToIndra: boolean
      pausedUntil: number
    }
    expect(firstBody.error).toBe('cloud_credits_exhausted')
    expect(firstBody.retryable).toBe(false)
    expect(firstBody.fallbackToIndra).toBe(true)
    expect(typeof firstBody.pausedUntil).toBe('number')
    expect(firstBody.pausedUntil).toBeGreaterThan(Date.now())
    expect(toFileCalls).toBe(1)

    uploadedBuffer = null
    toFileCalls = 0
    const second = await POST(buildRequest({ file: { name: 'b.pdf', type: 'application/pdf' } }))
    expect(second.status).toBe(402)
    expect(await second.json()).toEqual(firstBody)
    expect(toFileCalls).toBe(0)
    expect(uploadedBuffer).toBeNull()
  })

  it('clears the cooldown after expiry so the next request probes once and recovers on 200', async () => {
    const originalNow = Date.now
    let now = 1_800_000_000_000
    Date.now = () => now
    process.env.LLAMA_CLOUD_COOLDOWN_MS = '60000'
    try {
      failParse = creditError()
      const first = await POST(buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }))
      expect(first.status).toBe(402)
      const firstBody = (await first.json()) as { pausedUntil: number }
      expect(firstBody.pausedUntil).toBe(now + 60_000)

      now += 60_001
      failParse = null
      parsedMarkdown = '| SL | Description |\n| --- | --- |\n| 1 | Item |'
      uploadedBuffer = null
      toFileCalls = 0
      const recovered = await POST(buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }))
      expect(recovered.status).toBe(200)
      expect(toFileCalls).toBe(1)
      expect(getCloudReaderPausedUntil()).toBe(0)

      failParse = creditError()
      toFileCalls = 0
      const reTripped = await POST(buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }))
      expect(reTripped.status).toBe(402)
      expect(((await reTripped.json()) as { pausedUntil: number }).pausedUntil).toBe(now + 60_000)
      expect(toFileCalls).toBe(1)

      toFileCalls = 0
      const shortCircuited = await POST(buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }))
      expect(shortCircuited.status).toBe(402)
      expect(toFileCalls).toBe(0)
    } finally {
      Date.now = originalNow
    }
  })

  it('returns 402 cloud_storage_limit without tripping the credit cooldown', async () => {
    failParse = httpError(402, 'You have exceeded your storage limit')
    const first = await POST(buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }))
    expect(first.status).toBe(402)
    const firstBody = (await first.json()) as Record<string, unknown>
    expect(firstBody).toEqual({
      error: 'cloud_storage_limit',
      retryable: false,
      fallbackToIndra: true,
    })
    expect('pausedUntil' in firstBody).toBe(false)
    expect(getCloudReaderPausedUntil()).toBe(0)

    uploadedBuffer = null
    toFileCalls = 0
    const second = await POST(buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }))
    expect(second.status).toBe(402)
    expect(((await second.json()) as { error: string }).error).toBe('cloud_storage_limit')
    expect(toFileCalls).toBe(1)
  })

  it('maps 429, 5xx, auth failures and aborts to structured non-tripping errors', async () => {
    failParse = httpError(429, 'Too many requests')
    const rate = await POST(buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }))
    expect(rate.status).toBe(429)
    expect(await rate.json()).toEqual({
      error: 'cloud_rate_limited',
      retryable: true,
      fallbackToIndra: true,
    })
    expect(getCloudReaderPausedUntil()).toBe(0)

    failParse = httpError(503, 'Service unavailable')
    const unavailable = await POST(buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }))
    expect(unavailable.status).toBe(502)
    expect(await unavailable.json()).toEqual({
      error: 'cloud_unavailable',
      retryable: true,
      fallbackToIndra: true,
    })
    expect(getCloudReaderPausedUntil()).toBe(0)

    failParse = httpError(401, `Invalid key ${FAKE_SECRET}`)
    const auth = await POST(buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }))
    expect(auth.status).toBe(503)
    const authText = await auth.text()
    expect(JSON.parse(authText)).toEqual({
      error: 'cloud_reader_unconfigured',
      retryable: false,
      fallbackToIndra: true,
    })
    expect(authText).not.toContain(FAKE_SECRET)

    failParse = Object.assign(new Error('Aborted'), { name: 'AbortError' })
    const aborted = await POST(buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }))
    expect(aborted.status).toBe(499)
    expect(await aborted.json()).toEqual({
      error: 'cancelled',
      retryable: false,
      fallbackToIndra: false,
    })
  })

  it('classifies provider errors without secrets and resolves env overrides', () => {
    expect(resolveCloudReaderTier()).toBe('cost_effective')
    expect(resolveCloudReaderTier('agentic')).toBe('agentic')
    expect(resolveCloudReaderTier('not-a-tier')).toBe('cost_effective')
    expect(resolveCloudReaderMaxPages()).toBe(20)
    expect(resolveCloudReaderMaxPages('5')).toBe(5)
    expect(resolveCloudReaderMaxPages('500')).toBe(100)
    expect(resolveCloudReaderMaxPages('nope')).toBe(20)
    expect(resolveCloudReaderVersion()).toBe('latest')
    expect(resolveCloudReaderVersion('v2')).toBe('v2')
    expect(resolveCloudReaderCooldownMs()).toBe(30 * 60 * 1000)
    expect(resolveCloudReaderCooldownMs('5000')).toBe(5000)
    expect(resolveCloudReaderCooldownMs('999999999999')).toBe(24 * 60 * 60 * 1000)
    expect(resolveCloudReaderCooldownMs('-1')).toBe(30 * 60 * 1000)
    expect(resolveCloudReaderCooldownMs('nope')).toBe(30 * 60 * 1000)

    const abort = classifyLlamaParseError(new DOMException('Aborted', 'AbortError'))
    expect(abort).toEqual({
      status: 499,
      payload: { error: 'cancelled', retryable: false, fallbackToIndra: false },
    })
    const forbidden = classifyLlamaParseError(httpError(403, 'forbidden secret'))
    expect(forbidden).toEqual({
      status: 503,
      payload: { error: 'cloud_reader_unconfigured', retryable: false, fallbackToIndra: true },
    })
    const storage = classifyLlamaParseError(httpError(402, 'files directory limit reached'))
    expect(storage.payload.error).toBe('cloud_storage_limit')
    expect(getCloudReaderPausedUntil()).toBe(0)
  })

  it('honors tier, version and page-cap env overrides', async () => {
    parsedMarkdown = '| SL | Description |\n| --- | --- |\n| 1 | Item |'
    process.env.LLAMA_CLOUD_TIER = 'agentic'
    process.env.LLAMA_CLOUD_VERSION = 'v2'
    process.env.LLAMA_CLOUD_MAX_PAGES = '5'
    const response = await POST(
      buildRequest({ file: { name: 'a.pdf', type: 'application/pdf' } }),
    )
    expect(response.status).toBe(200)
    expect(((await response.json()) as { tier: string }).tier).toBe('agentic')
    expect(uploadedTier).toBe('agentic')
    expect(parseCreateParams).toMatchObject({
      tier: 'agentic',
      version: 'v2',
      page_ranges: { max_pages: 5 },
    })
  })
})
