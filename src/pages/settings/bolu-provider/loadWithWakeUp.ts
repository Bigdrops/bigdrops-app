import {
  classifyAppError,
  type ClassifiedAppError,
} from '@/lib/errors/classifyAppError'

/**
 * Silent wake-up loop for initial read requests against a sleeping Cloudzyro
 * container. Owns its own per-attempt timeout and is fully abortable.
 */
export interface WakeUpOptions {
  signal?: AbortSignal
  online?: boolean
  maxAttempts?: number
  timeoutMs?: number
  delaysMs?: number[]
  onAttempt?: (attempt: number, total: number) => void
}

export const WAKE_UP_ATTEMPTS = 6
const DEFAULT_TIMEOUT_MS = 12000
const DEFAULT_DELAYS_MS = [1000, 2000, 3000, 4000, 5000]

function abortError(): Error {
  const error = new Error('Cancelled.')
  error.name = 'AbortError'
  return error
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort() {
      clearTimeout(timer)
      reject(abortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function loadWithWakeUp<T>(
  request: (signal: AbortSignal) => Promise<T>,
  options: WakeUpOptions = {},
): Promise<T> {
  const total = Math.max(1, options.maxAttempts ?? WAKE_UP_ATTEMPTS)
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const delays = options.delaysMs ?? DEFAULT_DELAYS_MS
  let last: ClassifiedAppError | null = null

  for (let attempt = 1; attempt <= total; attempt += 1) {
    if (options.signal?.aborted) throw abortError()
    if (options.online === false) throw classifyAppError({ code: 'offline' }, { online: false })

    const controller = new AbortController()
    const forwardAbort = () => controller.abort()
    options.signal?.addEventListener('abort', forwardAbort, { once: true })
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const value = await request(controller.signal)
      if (options.signal?.aborted) throw abortError()
      return value
    } catch (error) {
      // The attempt's own timer aborted the request: report a retryable timeout.
      const attemptTimedOut = controller.signal.aborted && !options.signal?.aborted
      const classified = attemptTimedOut
        ? classifyAppError({ name: 'TimeoutError', message: 'Request timed out' })
        : classifyAppError(error, { online: options.online })
      last = classified
      if (!classified.retryable) throw classified
      if (options.signal?.aborted) throw abortError()
      if (attempt === total) break
      options.onAttempt?.(attempt + 1, total)
      const base = delays[attempt - 1] ?? 1000
      const jitter = Math.floor(Math.random() * 250)
      await sleep(base + jitter, options.signal)
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', forwardAbort)
    }
  }

  throw last ?? classifyAppError({ message: 'wake-up failed' })
}
