/**
 * Pure client reader routing policy:
 * - Web always uses Cloud and never Indra.
 * - Android on-device uses Indra for images only with zero network/escalation.
 * - Android cloud PDFs never fall back to Indra.
 * - Opt-in auto / cloud image fallback, pause skipping, and abort semantics.
 */
import { beforeEach, describe, expect, it } from 'bun:test'
import {
  CloudReaderError,
  FALLBACK_REASON_LABELS,
  READER_BADGE_LABELS,
  cloudReaderErrorMessage,
  getClientCloudPausedUntil,
  isImageFile,
  noteCloudPausedUntil,
  readDocumentWithRouting,
  resetClientCloudCircuit,
  type FallbackReason,
  type ReadDocumentWithRoutingOptions,
} from '../../lib/ai-assistant/attachments/readerRouter'

const cloudData = {
  htmlTables: ['<table><tr><td>1</td></tr></table>'],
  markdown: '| SL | Description |\n| --- | --- |\n| 1 | Item |',
}
const indraData = {
  htmlTables: ['<table><tr><td>2</td></tr></table>'],
  markdown: 'indra-markdown-must-not-leak',
  rotation: 0,
  skew: 0,
}

function pdfFile(): File {
  return new File(['%PDF synthetic'], 'quote.pdf', { type: 'application/pdf' })
}

function imageFile(): File {
  return new File(['synthetic-image'], 'receipt.jpg', { type: 'image/jpeg' })
}

function cloudFailure(code: string, extra: ConstructorParameters<typeof CloudReaderError>[1] = {}) {
  return new CloudReaderError(cloudReaderErrorMessage(code) ?? code, { code, ...extra })
}

function setup(overrides: Partial<ReadDocumentWithRoutingOptions> = {}) {
  const state = {
    cloudCalls: 0,
    indraCalls: 0,
    indraFiles: [] as File[],
    cloudFiles: [] as File[],
    fallbackReasons: [] as FallbackReason[],
  }
  const options: ReadDocumentWithRoutingOptions = {
    file: pdfFile(),
    mode: 'cloud',
    isAndroid: false,
    isOnline: true,
    runIndra: async (file) => {
      state.indraCalls += 1
      state.indraFiles.push(file)
      return indraData
    },
    runCloud: async (file) => {
      state.cloudCalls += 1
      state.cloudFiles.push(file)
      return cloudData
    },
    onFallback: (reason) => {
      state.fallbackReasons.push(reason)
    },
    ...overrides,
  }
  return { state, options }
}

beforeEach(() => {
  resetClientCloudCircuit()
})

describe('client pause helpers and file type checks', () => {
  it('records the furthest pause, ignores invalid values, clears once expired', () => {
    expect(getClientCloudPausedUntil(100)).toBe(0)
    expect(noteCloudPausedUntil(undefined, 100)).toBe(0)
    expect(noteCloudPausedUntil('soon', 100)).toBe(0)
    expect(noteCloudPausedUntil(Number.NaN, 100)).toBe(0)

    expect(noteCloudPausedUntil(500, 100)).toBe(500)
    expect(noteCloudPausedUntil(400, 100)).toBe(500)
    expect(noteCloudPausedUntil(900, 100)).toBe(900)

    expect(getClientCloudPausedUntil(899)).toBe(900)
    expect(getClientCloudPausedUntil(900)).toBe(0)
    expect(getClientCloudPausedUntil(901)).toBe(0)

    noteCloudPausedUntil(2000, 100)
    resetClientCloudCircuit()
    expect(getClientCloudPausedUntil(100)).toBe(0)
  })

  it('recognizes image files and rejects PDFs', () => {
    expect(isImageFile(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).toBe(true)
    expect(isImageFile(new File(['x'], 'a.png', { type: 'image/png' }))).toBe(true)
    expect(isImageFile(new File(['x'], 'a.webp', { type: 'image/webp' }))).toBe(true)
    expect(isImageFile(new File(['x'], 'a.jpg', { type: 'image/jpg' }))).toBe(true)
    expect(isImageFile(new File(['x'], 'a.png', { type: '' }))).toBe(true)
    expect(isImageFile(pdfFile())).toBe(false)
    expect(isImageFile(new File(['x'], 'a.txt', { type: 'text/plain' }))).toBe(false)
  })

  it('exposes badge and fallback labels', () => {
    expect(READER_BADGE_LABELS.indra).toBe('Read on device · Indra')
    expect(READER_BADGE_LABELS.llamaparse).toBe('Cloud Reader · LlamaParse')
    expect(FALLBACK_REASON_LABELS).toEqual({
      cloud_credits_exhausted: 'Cloud credits exhausted',
      cloud_paused: 'Cloud paused',
      offline: 'Offline',
      cloud_rate_limited: 'Cloud busy',
      cloud_unavailable: 'Cloud unavailable',
    })
  })
})

describe('Web routing (never Indra)', () => {
  it('always uses Cloud even when mode is on-device', async () => {
    const { state, options } = setup({ file: imageFile(), mode: 'on-device', isAndroid: false })
    const outcome = await readDocumentWithRouting(options)
    expect(outcome).toEqual({
      htmlTables: cloudData.htmlTables,
      markdown: cloudData.markdown,
      reader: 'llamaparse',
    })
    expect(state.cloudCalls).toBe(1)
    expect(state.indraCalls).toBe(0)
  })

  it('throws offline when there is no network', async () => {
    const { state, options } = setup({ isOnline: false, isAndroid: false })
    const error = await readDocumentWithRouting(options).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(CloudReaderError)
    expect((error as CloudReaderError).code).toBe('offline')
    expect(error instanceof Error ? error.message : '').toContain("You're offline")
    expect(state.cloudCalls).toBe(0)
    expect(state.indraCalls).toBe(0)
  })

  it('never falls back to Indra on 402, 429, 503 or network failures', async () => {
    for (const failure of [
      cloudFailure('cloud_credits_exhausted', { status: 402, fallbackToIndra: true }),
      cloudFailure('cloud_rate_limited', { status: 429, retryable: true, fallbackToIndra: true }),
      cloudFailure('cloud_unavailable', { status: 502, retryable: true, fallbackToIndra: true }),
      cloudFailure('cloud_reader_unconfigured', { status: 503, fallbackToIndra: true }),
      Object.assign(new TypeError('Failed to fetch'), { code: 'network_error' }),
    ]) {
      resetClientCloudCircuit()
      const { state, options } = setup({
        isAndroid: false,
        runCloud: async () => {
          state.cloudCalls += 1
          throw failure
        },
      })
      const error = await readDocumentWithRouting(options).catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(CloudReaderError)
      expect(state.cloudCalls).toBe(1)
      expect(state.indraCalls).toBe(0)
    }
  })

  it('short-circuits with a 402 credits error while the client pause is active', async () => {
    noteCloudPausedUntil(Date.now() + 60_000)
    const { state, options } = setup({ isAndroid: false })
    const error = await readDocumentWithRouting(options).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(CloudReaderError)
    expect((error as CloudReaderError).code).toBe('cloud_credits_exhausted')
    expect((error as CloudReaderError).status).toBe(402)
    expect(error instanceof Error ? error.message : '').toContain('credits are exhausted')
    expect(state.cloudCalls).toBe(0)
    expect(state.indraCalls).toBe(0)
  })
})

describe('Android on-device routing', () => {
  it('uses Indra for images with zero cloud calls and no markdown leak', async () => {
    const file = imageFile()
    const { state, options } = setup({ file, mode: 'on-device', isAndroid: true, isOnline: false })
    const outcome = await readDocumentWithRouting(options)
    expect(outcome).toEqual({
      htmlTables: indraData.htmlTables,
      markdown: '',
      reader: 'indra',
    })
    expect(state.indraCalls).toBe(1)
    expect(state.indraFiles[0]).toBe(file)
    expect(state.cloudCalls).toBe(0)
    expect(state.fallbackReasons).toEqual([])
  })

  it('rejects PDFs on device without calling either reader', async () => {
    const { state, options } = setup({ file: pdfFile(), mode: 'on-device', isAndroid: true })
    const error = await readDocumentWithRouting(options).catch((caught: unknown) => caught)
    expect(error instanceof Error ? error.message : '').toContain('On-device reading supports JPG, PNG or WebP')
    expect(state.indraCalls).toBe(0)
    expect(state.cloudCalls).toBe(0)
  })
})

describe('Android cloud routing', () => {
  it('uses Cloud for PDFs and never falls back to Indra', async () => {
    const { state, options } = setup({ file: pdfFile(), mode: 'cloud', isAndroid: true })
    const outcome = await readDocumentWithRouting(options)
    expect(outcome.reader).toBe('llamaparse')
    expect(outcome.markdown).toBe(cloudData.markdown)
    expect(state.cloudCalls).toBe(1)
    expect(state.indraCalls).toBe(0)

    resetClientCloudCircuit()
    const failing = setup({
      file: pdfFile(),
      mode: 'cloud',
      isAndroid: true,
      runCloud: async () => {
        failing.state.cloudCalls += 1
        throw cloudFailure('cloud_credits_exhausted', {
          status: 402,
          fallbackToIndra: true,
          pausedUntil: Date.now() + 60_000,
        })
      },
    })
    const error = await readDocumentWithRouting(failing.options).catch((caught: unknown) => caught)
    expect((error as CloudReaderError).code).toBe('cloud_credits_exhausted')
    expect(failing.state.cloudCalls).toBe(1)
    expect(failing.state.indraCalls).toBe(0)
  })

  it('throws offline or paused errors for PDFs without calling either reader', async () => {
    const offline = setup({ file: pdfFile(), mode: 'cloud', isAndroid: true, isOnline: false })
    const offlineError = await readDocumentWithRouting(offline.options).catch((caught: unknown) => caught)
    expect((offlineError as CloudReaderError).code).toBe('offline')
    expect(offline.state.cloudCalls).toBe(0)
    expect(offline.state.indraCalls).toBe(0)

    noteCloudPausedUntil(Date.now() + 60_000)
    const paused = setup({ file: pdfFile(), mode: 'cloud', isAndroid: true })
    const pausedError = await readDocumentWithRouting(paused.options).catch((caught: unknown) => caught)
    expect((pausedError as CloudReaderError).code).toBe('cloud_credits_exhausted')
    expect((pausedError as CloudReaderError).pausedUntil ?? 0).toBeGreaterThan(Date.now())
    expect(paused.state.cloudCalls).toBe(0)
    expect(paused.state.indraCalls).toBe(0)
  })

  it('handles cloud images happily on Cloud', async () => {
    const { state, options } = setup({ file: imageFile(), mode: 'cloud', isAndroid: true })
    const outcome = await readDocumentWithRouting(options)
    expect(outcome.reader).toBe('llamaparse')
    expect(state.cloudCalls).toBe(1)
    expect(state.indraCalls).toBe(0)
  })

  it('falls back cloud images to Indra on the same File for 402, 429, 503 and timeout', async () => {
    const cases: Array<{ failure: unknown; reason: FallbackReason; pause?: number }> = [
      {
        failure: cloudFailure('cloud_credits_exhausted', {
          status: 402,
          fallbackToIndra: true,
          pausedUntil: Date.now() + 60_000,
        }),
        reason: 'cloud_credits_exhausted',
        pause: Date.now() + 60_000,
      },
      {
        failure: cloudFailure('cloud_rate_limited', { status: 429, retryable: true, fallbackToIndra: true }),
        reason: 'cloud_rate_limited',
      },
      {
        failure: cloudFailure('cloud_unavailable', { status: 502, retryable: true, fallbackToIndra: true }),
        reason: 'cloud_unavailable',
      },
      {
        failure: Object.assign(new Error('provider timed out'), { name: 'TimeoutError' }),
        reason: 'cloud_unavailable',
      },
    ]

    for (const testCase of cases) {
      resetClientCloudCircuit()
      const file = imageFile()
      const failingState = {
        cloudCalls: 0,
        indraCalls: 0,
      }
      const indraFiles: File[] = []
      const fallbackReasons: FallbackReason[] = []
      const outcome = await readDocumentWithRouting({
        file,
        mode: 'cloud',
        isAndroid: true,
        isOnline: true,
        runCloud: async () => {
          failingState.cloudCalls += 1
          throw testCase.failure
        },
        runIndra: async (indraFile) => {
          failingState.indraCalls += 1
          indraFiles.push(indraFile)
          return indraData
        },
        onFallback: (reason) => fallbackReasons.push(reason),
      })
      expect(outcome.reader).toBe('indra')
      expect(outcome.fallbackReason).toBe(testCase.reason)
      expect(outcome.markdown).toBe('')
      expect(failingState.cloudCalls).toBe(1)
      expect(failingState.indraCalls).toBe(1)
      expect(indraFiles[0]).toBe(file)
      expect(fallbackReasons).toEqual([testCase.reason])
      if (testCase.pause) expect(getClientCloudPausedUntil()).toBe(testCase.pause)
    }
  })

  it('skips the cloud upload for cloud images when offline or paused', async () => {
    const offlineFile = imageFile()
    const offline = setup({
      file: offlineFile,
      mode: 'cloud',
      isAndroid: true,
      isOnline: false,
    })
    const offlineOutcome = await readDocumentWithRouting(offline.options)
    expect(offlineOutcome.reader).toBe('indra')
    expect(offlineOutcome.fallbackReason).toBe('offline')
    expect(offline.state.cloudCalls).toBe(0)
    expect(offline.state.indraFiles[0]).toBe(offlineFile)

    noteCloudPausedUntil(Date.now() + 60_000)
    const pausedFile = imageFile()
    const paused = setup({ file: pausedFile, mode: 'cloud', isAndroid: true })
    const pausedOutcome = await readDocumentWithRouting(paused.options)
    expect(pausedOutcome.reader).toBe('indra')
    expect(pausedOutcome.fallbackReason).toBe('cloud_paused')
    expect(paused.state.cloudCalls).toBe(0)
    expect(paused.state.indraFiles[0]).toBe(pausedFile)
  })

  it('does not fall back when the cloud error forbids it', async () => {
    const { state, options } = setup({
      file: imageFile(),
      mode: 'cloud',
      isAndroid: true,
      runCloud: async () => {
        state.cloudCalls += 1
        throw cloudFailure('cloud_reader_failed', { status: 502, fallbackToIndra: false })
      },
    })
    const error = await readDocumentWithRouting(options).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(CloudReaderError)
    expect((error as CloudReaderError).code).toBe('cloud_reader_failed')
    expect(state.cloudCalls).toBe(1)
    expect(state.indraCalls).toBe(0)
  })
})

describe('Android auto routing (explicit opt-in)', () => {
  it('uses Cloud for an image when online and not paused', async () => {
    const { state, options } = setup({ file: imageFile(), mode: 'auto', isAndroid: true })
    const outcome = await readDocumentWithRouting(options)
    expect(outcome.reader).toBe('llamaparse')
    expect(outcome.markdown).toBe(cloudData.markdown)
    expect(state.cloudCalls).toBe(1)
    expect(state.indraCalls).toBe(0)
  })

  it('skips the upload and reads on device when offline or paused', async () => {
    const offline = setup({
      file: imageFile(),
      mode: 'auto',
      isAndroid: true,
      isOnline: false,
    })
    const offlineOutcome = await readDocumentWithRouting(offline.options)
    expect(offlineOutcome.reader).toBe('indra')
    expect(offlineOutcome.fallbackReason).toBe('offline')
    expect(offline.state.cloudCalls).toBe(0)
    expect(offline.state.indraCalls).toBe(1)

    noteCloudPausedUntil(Date.now() + 60_000)
    const paused = setup({ file: imageFile(), mode: 'auto', isAndroid: true })
    const pausedOutcome = await readDocumentWithRouting(paused.options)
    expect(pausedOutcome.reader).toBe('indra')
    expect(pausedOutcome.fallbackReason).toBe('cloud_credits_exhausted')
    expect(paused.state.cloudCalls).toBe(0)
    expect(paused.state.indraCalls).toBe(1)
  })

  it('falls back auto images to Indra on cloud failure', async () => {
    const file = imageFile()
    const { state, options } = setup({
      file,
      mode: 'auto',
      isAndroid: true,
      runCloud: async () => {
        state.cloudCalls += 1
        throw cloudFailure('cloud_rate_limited', { status: 429, retryable: true, fallbackToIndra: true })
      },
    })
    const outcome = await readDocumentWithRouting(options)
    expect(outcome.reader).toBe('indra')
    expect(outcome.fallbackReason).toBe('cloud_rate_limited')
    expect(state.cloudCalls).toBe(1)
    expect(state.indraCalls).toBe(1)
    expect(state.indraFiles[0]).toBe(file)
  })

  it('never falls back to Indra for auto PDFs', async () => {
    const offline = setup({ file: pdfFile(), mode: 'auto', isAndroid: true, isOnline: false })
    const offlineError = await readDocumentWithRouting(offline.options).catch((caught: unknown) => caught)
    expect((offlineError as CloudReaderError).code).toBe('offline')
    expect(offline.state.indraCalls).toBe(0)

    noteCloudPausedUntil(Date.now() + 60_000)
    const paused = setup({ file: pdfFile(), mode: 'auto', isAndroid: true })
    const pausedError = await readDocumentWithRouting(paused.options).catch((caught: unknown) => caught)
    expect((pausedError as CloudReaderError).code).toBe('cloud_credits_exhausted')
    expect(paused.state.indraCalls).toBe(0)

    resetClientCloudCircuit()
    const failing = setup({
      file: pdfFile(),
      mode: 'auto',
      isAndroid: true,
      runCloud: async () => {
        failing.state.cloudCalls += 1
        throw cloudFailure('cloud_credits_exhausted', {
          status: 402,
          fallbackToIndra: true,
          pausedUntil: Date.now() + 60_000,
        })
      },
    })
    const error = await readDocumentWithRouting(failing.options).catch((caught: unknown) => caught)
    expect((error as CloudReaderError).code).toBe('cloud_credits_exhausted')
    expect(failing.state.cloudCalls).toBe(1)
    expect(failing.state.indraCalls).toBe(0)
  })
})

describe('Abort handling (never falls back to Indra)', () => {
  it('rejects a pre-aborted signal before any reader runs', async () => {
    const controller = new AbortController()
    controller.abort()
    const { state, options } = setup({
      file: imageFile(),
      mode: 'auto',
      isAndroid: true,
      signal: controller.signal,
    })
    const error = await readDocumentWithRouting(options).catch((caught: unknown) => caught)
    expect((error as Error).name).toBe('AbortError')
    expect(state.cloudCalls).toBe(0)
    expect(state.indraCalls).toBe(0)
  })

  it('stops immediately when cloud rejects with AbortError during auto/cloud image routing', async () => {
    for (const mode of ['auto', 'cloud'] as const) {
      const { state, options } = setup({
        file: imageFile(),
        mode,
        isAndroid: true,
        runCloud: async () => {
          state.cloudCalls += 1
          throw new DOMException('Aborted', 'AbortError')
        },
      })
      const error = await readDocumentWithRouting(options).catch((caught: unknown) => caught)
      expect((error as Error).name).toBe('AbortError')
      expect(state.cloudCalls).toBe(1)
      expect(state.indraCalls).toBe(0)
    }
  })

  it('does not fall back when the cloud rejects with a cancelled error', async () => {
    const { state, options } = setup({
      file: imageFile(),
      mode: 'auto',
      isAndroid: true,
      runCloud: async () => {
        state.cloudCalls += 1
        throw cloudFailure('cancelled', { status: 499, fallbackToIndra: true })
      },
    })
    const error = await readDocumentWithRouting(options).catch((caught: unknown) => caught)
    expect((error as Error).name).toBe('AbortError')
    expect(state.cloudCalls).toBe(1)
    expect(state.indraCalls).toBe(0)
  })

  it('stops immediately when the signal aborts during on-device reading', async () => {
    const controller = new AbortController()
    const { state, options } = setup({
      file: imageFile(),
      mode: 'on-device',
      isAndroid: true,
      signal: controller.signal,
      runIndra: async () => {
        state.indraCalls += 1
        controller.abort()
        throw new DOMException('Aborted', 'AbortError')
      },
    })
    const error = await readDocumentWithRouting(options).catch((caught: unknown) => caught)
    expect((error as Error).name).toBe('AbortError')
    expect(state.indraCalls).toBe(1)
    expect(state.cloudCalls).toBe(0)
  })
})
