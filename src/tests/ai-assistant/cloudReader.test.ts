/**
 * Cloud Reader client seam: file validation, authenticated upload, native API
 * base fallback, single 401 retry, abort propagation, structured errors, plus
 * composer reader gating, confirmation provenance badges and honest status
 * copy. No client documents are committed.
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test'

let android = false
let nativePlatform = false
let sessionToken: string | null = 'token-a'
let refreshedToken: string | null = 'token-b'
let refreshCalls = 0
let fetchCalls: Array<{ url: string; init: RequestInit }> = []

const originalFetch = globalThis.fetch

mock.module('@/lib/native/capacitor', () => ({
  isAndroidNative: () => android,
  isNativePlatform: () => nativePlatform,
}))

mock.module('@/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: sessionToken ? { access_token: sessionToken } : null } }),
      refreshSession: async () => {
        refreshCalls += 1
        return {
          data: { session: refreshedToken ? { access_token: refreshedToken } : null },
          error: null,
        }
      },
    },
  },
}))

const { validateCloudReaderFile, cloudParseBridge, CLOUD_READER_MAX_BYTES } = await import(
  '../../lib/ai-assistant/attachments/cloudParseBridge'
)
const {
  getClientCloudPausedUntil,
  resetClientCloudCircuit,
  CloudReaderError,
} = await import('../../lib/ai-assistant/attachments/readerRouter')
type CloudReaderErrorInstance = InstanceType<typeof CloudReaderError>
const { BoluAttachmentComposerControl, READER_STATUS } = await import(
  '../../components/ai-assistant/chat/attachment-composer-control'
)
const { BoluAttachmentConfirmation } = await import(
  '../../components/ai-assistant/chat/attachment-confirmation'
)
const composerSource = readFileSync(
  new URL('../../components/ai-assistant/chat/attachment-composer-control.tsx', import.meta.url),
  'utf8',
)
const confirmationSource = readFileSync(
  new URL('../../components/ai-assistant/chat/attachment-confirmation.tsx', import.meta.url),
  'utf8',
)

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  android = false
  nativePlatform = false
  sessionToken = 'token-a'
  refreshedToken = 'token-b'
  refreshCalls = 0
  fetchCalls = []
  resetClientCloudCircuit()
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetchCalls.push({ url: String(input), init: init ?? {} })
    return jsonResponse({ markdown: '', htmlTables: [] })
  }) as typeof fetch
})

afterAll(() => {
  globalThis.fetch = originalFetch
  resetClientCloudCircuit()
})

describe('Cloud Reader file validation', () => {
  it('accepts PDF, JPG, PNG and WebP and rejects unsupported or oversized files', () => {
    expect(validateCloudReaderFile(new File(['x'], 'a.pdf', { type: 'application/pdf' }))).toBeNull()
    expect(validateCloudReaderFile(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).toBeNull()
    expect(validateCloudReaderFile(new File(['x'], 'a.png', { type: 'image/png' }))).toBeNull()
    expect(validateCloudReaderFile(new File(['x'], 'a.webp', { type: 'image/webp' }))).toBeNull()
    expect(validateCloudReaderFile(new File(['x'], 'a.pdf', { type: 'application/octet-stream' }))).toBeNull()

    expect(validateCloudReaderFile(new File(['x'], 'a.txt', { type: 'text/plain' }))).toBe(
      'Choose a PDF, JPG, PNG or WebP document.',
    )
    expect(validateCloudReaderFile(new File(['x'], 'a.exe', { type: '' }))).toBe(
      'Choose a PDF, JPG, PNG or WebP document.',
    )
    const oversized = {
      name: 'big.pdf',
      type: 'application/pdf',
      size: CLOUD_READER_MAX_BYTES + 1,
    } as File
    expect(validateCloudReaderFile(oversized)).toBe('The document is larger than the 10 MB limit.')
  })

  it('rejects unsupported and oversized files before making a network request', async () => {
    await expect(
      cloudParseBridge.parse(new File(['x'], 'notes.txt', { type: 'text/plain' })),
    ).rejects.toThrow('Choose a PDF, JPG, PNG or WebP document.')
    await expect(
      cloudParseBridge.parse({
        name: 'big.pdf',
        type: 'application/pdf',
        size: CLOUD_READER_MAX_BYTES + 1,
      } as File),
    ).rejects.toThrow('10 MB')
    expect(fetchCalls.length).toBe(0)
  })
})

describe('Cloud Reader client bridge', () => {
  it('posts an authenticated multipart upload to /api/bolu-parse on web', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push({ url: String(input), init: init ?? {} })
      return jsonResponse({
        markdown: '| SL | Description |\n| --- | --- |\n| 1 | Item |',
        htmlTables: ['<table></table>'],
        pages: 1,
        tier: 'cost_effective',
      })
    }) as typeof fetch

    const result = await cloudParseBridge.parse(
      new File(['%PDF synthetic'], 'quote.pdf', { type: 'application/pdf' }),
      { tenantId: 'tenant-1' },
    )

    expect(result).toEqual({
      htmlTables: ['<table></table>'],
      markdown: '| SL | Description |\n| --- | --- |\n| 1 | Item |',
    })
    expect(fetchCalls.length).toBe(1)
    expect(fetchCalls[0].url).toBe('/api/bolu-parse')
    const init = fetchCalls[0].init
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('include')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-a')
    const form = init.body as FormData
    expect(form.get('tenantId')).toBe('tenant-1')
    expect((form.get('file') as File).name).toBe('quote.pdf')
  })

  it('uses the Cloudzyro backend on native when VITE_API_URL is unset', async () => {
    if ((import.meta.env.VITE_API_URL || '').trim()) return
    nativePlatform = true
    await cloudParseBridge.parse(new File(['x'], 'a.pdf', { type: 'application/pdf' }))
    expect(fetchCalls[0].url).toBe('https://bourxe-api.cloudzyro.app/api/bolu-parse')

    nativePlatform = false
    fetchCalls = []
    await cloudParseBridge.parse(new File(['x'], 'a.pdf', { type: 'application/pdf' }))
    expect(fetchCalls[0].url).toBe('/api/bolu-parse')
  })

  it('refreshes once on a 401 and retries with the refreshed token', async () => {
    refreshedToken = 'token-b'
    let attempts = 0
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      attempts += 1
      fetchCalls.push({ url: String(input), init: init ?? {} })
      if (attempts === 1) return jsonResponse({ error: 'Sign in to use Bolu.' }, 401)
      return jsonResponse({ markdown: 'ok', htmlTables: [] })
    }) as typeof fetch

    const result = await cloudParseBridge.parse(new File(['x'], 'a.pdf', { type: 'application/pdf' }))
    expect(result.markdown).toBe('ok')
    expect(refreshCalls).toBe(1)
    expect(attempts).toBe(2)
    expect((fetchCalls[1].init.headers as Record<string, string>).Authorization).toBe('Bearer token-b')
  })

  it('surfaces structured server errors', async () => {
    globalThis.fetch = (async () =>
      jsonResponse(
        { error: 'Cloud Reader is not configured on this server.', code: 'cloud_reader_unconfigured' },
        503,
      )) as typeof fetch

    const error = await cloudParseBridge
      .parse(new File(['x'], 'a.pdf', { type: 'application/pdf' }))
      .catch((caught: unknown) => caught) as Error & { status?: number; code?: string }
    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe('Cloud Reader is not configured on this server.')
    expect(error.code).toBe('cloud_reader_unconfigured')
    expect(error.status).toBe(503)
  })

  it('records pausedUntil from a 402 credits response and throws a typed CloudReaderError', async () => {
    const pausedUntil = Date.now() + 60_000
    globalThis.fetch = (async () =>
      jsonResponse(
        {
          error: 'cloud_credits_exhausted',
          retryable: false,
          fallbackToIndra: true,
          pausedUntil,
        },
        402,
      )) as typeof fetch

    const error = await cloudParseBridge
      .parse(new File(['x'], 'a.pdf', { type: 'application/pdf' }))
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(CloudReaderError)
    const cloudError = error as CloudReaderErrorInstance
    expect(cloudError.status).toBe(402)
    expect(cloudError.code).toBe('cloud_credits_exhausted')
    expect(cloudError.retryable).toBe(false)
    expect(cloudError.fallbackToIndra).toBe(true)
    expect(cloudError.pausedUntil).toBe(pausedUntil)
    expect(cloudError.message).toBe('Cloud Reader credits are exhausted. Please try again later.')
    expect(getClientCloudPausedUntil()).toBe(pausedUntil)
  })

  it('passes the AbortSignal to fetch and rejects when aborted', async () => {
    let started!: () => void
    const start = new Promise<void>((resolve) => {
      started = resolve
    })
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push({ url: String(input), init: init ?? {} })
      started()
      return new Promise<Response>((_, reject) => {
        const signal = init?.signal
        if (signal?.aborted) {
          reject(new DOMException('Aborted', 'AbortError'))
          return
        }
        signal?.addEventListener(
          'abort',
          () => reject(new DOMException('Aborted', 'AbortError')),
          { once: true },
        )
      })
    }) as typeof fetch

    const controller = new AbortController()
    const pending = cloudParseBridge.parse(
      new File(['x'], 'a.pdf', { type: 'application/pdf' }),
      { signal: controller.signal },
    )
    await start
    expect(fetchCalls[0].init.signal).toBe(controller.signal)
    controller.abort()
    await expect(pending).rejects.toThrow('Aborted')
  })
})

describe('BoluAttachmentComposerControl reader gating', () => {
  function renderComposer() {
    return renderToStaticMarkup(
      React.createElement(BoluAttachmentComposerControl, { onComplete: () => undefined }),
    )
  }

  it('offers only Cloud Reader on web', () => {
    android = false
    const web = renderComposer()
    expect(web).toContain('Cloud Reader (LlamaParse)')
    expect(web).not.toContain('On-device')
    expect(web).not.toContain('type="radio"')
    expect(web).toContain('application/pdf,image/jpeg,image/png,image/webp')
    expect((web.match(/type="file"/g) ?? []).length).toBe(1)
  })

  it('offers a 3-way selector on Android with On-device default and Auto hint', () => {
    android = true
    const html = renderComposer()
    expect(html).toContain('<fieldset')
    expect(html).toContain('<legend')
    expect(html).toContain('On-device')
    expect(html).toContain('Cloud')
    expect(html).toContain('Auto')
    expect(composerSource).toContain('Uses Cloud when online; switches back to device if unavailable')
    expect(html).toContain('Images only · offline · no upload. Choose Cloud or Auto for PDFs.')
    expect((html.match(/type="radio"/g) ?? []).length).toBe(3)
    expect((html.match(/type="file"/g) ?? []).length).toBe(1)
    expect(html).toContain('image/jpeg,image/png,image/webp')
    expect(html).not.toContain('application/pdf,image/jpeg,image/png,image/webp')
    const onDeviceRadio = html.match(/<input[^>]*type="radio"[^>]*value="on-device"[^>]*>/)?.[0] ?? ''
    expect(onDeviceRadio).toContain('checked')
  })

  it('uses distinct honest status copy, shows uploading state, and keeps reader branches separated', () => {
    expect(READER_STATUS.indra).toBe('Reading on device…')
    expect(READER_STATUS.cloud).toBe('Uploading & reading…')
    expect(READER_STATUS.cloudFallback).toBe('Cloud unavailable — reading on device…')
    expect(READER_STATUS.indra).not.toBe(READER_STATUS.cloud)
    expect(READER_STATUS.cloudFallback).not.toBe(READER_STATUS.cloud)

    expect(composerSource).toContain("state={status ? 'uploading' : error ? 'error' : 'done'}")
    expect(composerSource).toContain('<Spinner />')
    expect(composerSource).toContain('controllerRef.current?.abort()')
    expect(composerSource).toContain("result.reader === 'llamaparse' ? result.markdown : ''")
    expect(composerSource).toContain('parseIndraScan(')

    const indraBranch = composerSource.slice(
      composerSource.indexOf('runIndra: async'),
      composerSource.indexOf('runCloud: async'),
    )
    expect(indraBranch).toContain('indraBridge.scan')
    expect(indraBranch).not.toContain('cloudParseBridge')
    expect(indraBranch).not.toContain('markdown')

    const cloudBranch = composerSource.slice(
      composerSource.indexOf('runCloud: async'),
      composerSource.indexOf('onFallback:'),
    )
    expect(cloudBranch).toContain('cloudParseBridge.parse')
    expect(cloudBranch).not.toContain('indraBridge')

    const catchBlock = composerSource.slice(
      composerSource.indexOf('} catch (caught) {'),
      composerSource.indexOf('} finally {', composerSource.indexOf('} catch (caught) {')),
    )
    expect(catchBlock).toContain('setError(')
    expect(catchBlock).not.toContain('indraBridge')
    expect(catchBlock).not.toContain('cloudParseBridge')

    expect(confirmationSource).not.toContain('isAndroidNative')
    expect(confirmationSource).toContain('if (rows.length === 0) return null')
  })
})

describe('BoluAttachmentConfirmation reader provenance badge', () => {
  const row = {
    sl: 1,
    description: 'Cement 50kg',
    quantity: 2,
    unit: 'bag',
    unitPrice: 9000,
    amount: 18000,
    rawCell: 'Cement 50kg 2 bag 9000',
    confidence: 0.9,
    needsReview: false,
  }

  function renderConfirmation(extra: Record<string, unknown> = {}) {
    return renderToStaticMarkup(
      React.createElement(BoluAttachmentConfirmation, {
        rows: [row],
        onChange: () => undefined,
        onConfirm: () => undefined,
        onCancel: () => undefined,
        ...extra,
      }),
    )
  }

  it('renders a compact reader badge and fallback reason label', () => {
    const onDevice = renderConfirmation({
      reader: 'indra',
      fallbackReason: 'cloud_credits_exhausted',
    })
    expect(onDevice).toContain('Read on device · Indra')
    expect(onDevice).toContain('Cloud credits exhausted')
    expect(onDevice).toContain('Confirm rows')
    expect(onDevice).toContain('need review')

    const cloud = renderConfirmation({ reader: 'llamaparse' })
    expect(cloud).toContain('Cloud Reader · LlamaParse')
    expect(cloud).not.toContain('Cloud credits exhausted')

    const offlineFallback = renderConfirmation({ reader: 'indra', fallbackReason: 'offline' })
    expect(offlineFallback).toContain('Offline')
  })

  it('renders nothing when there are no rows', () => {
    expect(renderConfirmation({ rows: [], reader: 'indra' })).toBe('')
  })
})
