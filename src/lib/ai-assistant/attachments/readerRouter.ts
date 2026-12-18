/**
 * Pure client-side reader router for Bolu attachments.
 *
 * Policy:
 * - Web always uses Cloud Reader (LlamaParse) and never Indra.
 * - Android `on-device` uses Indra for images only: no network, no escalation.
 * - Android `cloud` uses Cloud for PDFs (never Indra), and falls back to Indra
 *   for images only when the cloud is unavailable/paused/offline/times out.
 * - Android `auto` is explicit opt-in to the same image fallback, skipping the
 *   upload when offline or while the in-memory credit pause is active.
 * - User cancellation (`AbortError` / aborted signal) always stops immediately
 *   and never falls back to Indra.
 */

import type { IndraScanResult } from './indraBridge'

export type ReaderMode = 'on-device' | 'cloud' | 'auto'
export type DocumentReader = 'indra' | 'llamaparse'
export type FallbackReason =
  | 'offline'
  | 'cloud_credits_exhausted'
  | 'cloud_paused'
  | 'cloud_rate_limited'
  | 'cloud_unavailable'

export interface CloudReaderErrorOptions {
  status?: number
  code?: string
  retryable?: boolean
  fallbackToIndra?: boolean
  pausedUntil?: number
}

export class CloudReaderError extends Error {
  status?: number
  code: string
  retryable: boolean
  fallbackToIndra: boolean
  pausedUntil?: number

  constructor(message: string, options: CloudReaderErrorOptions = {}) {
    super(message)
    this.name = 'CloudReaderError'
    this.status = options.status
    this.code = options.code ?? 'cloud_reader_failed'
    this.retryable = options.retryable ?? false
    this.fallbackToIndra = options.fallbackToIndra ?? false
    this.pausedUntil = options.pausedUntil
  }
}

const ERROR_MESSAGES: Record<string, string> = {
  cloud_credits_exhausted: 'Cloud Reader credits are exhausted. Please try again later.',
  cloud_storage_limit: 'Cloud Reader storage is full right now. Please try again later.',
  cloud_rate_limited: 'Cloud Reader is busy right now. Please try again shortly.',
  cloud_unavailable: 'Cloud Reader is unavailable right now. Please try again shortly.',
  cloud_reader_unconfigured: 'Cloud Reader is not configured on this server.',
  cloud_reader_failed: 'Cloud Reader could not read this document. Please try again.',
  offline: "You're offline. Connect to the internet to use Cloud Reader.",
  cancelled: 'Reading cancelled.',
}

export const CLOUD_READER_ERROR_CODES = new Set(Object.keys(ERROR_MESSAGES))

export const READER_BADGE_LABELS: Record<DocumentReader, string> = {
  indra: 'Read on device · Indra',
  llamaparse: 'Cloud Reader · LlamaParse',
}

export const FALLBACK_REASON_LABELS: Record<FallbackReason, string> = {
  cloud_credits_exhausted: 'Cloud credits exhausted',
  cloud_paused: 'Cloud paused',
  offline: 'Offline',
  cloud_rate_limited: 'Cloud busy',
  cloud_unavailable: 'Cloud unavailable',
}

export function cloudReaderErrorMessage(code: string): string | undefined {
  return ERROR_MESSAGES[code]
}

let clientCloudPausedUntil = 0

/** Records a server `pausedUntil` timestamp from a 402 credits response. */
export function noteCloudPausedUntil(pausedUntil: unknown, now = Date.now()): number {
  if (typeof pausedUntil === 'number' && Number.isFinite(pausedUntil) && pausedUntil > clientCloudPausedUntil) {
    clientCloudPausedUntil = pausedUntil
  }
  return getClientCloudPausedUntil(now)
}

/** Returns the active client pause timestamp, clearing it once expired. */
export function getClientCloudPausedUntil(now = Date.now()): number {
  if (clientCloudPausedUntil === 0) return 0
  if (now < clientCloudPausedUntil) return clientCloudPausedUntil
  clientCloudPausedUntil = 0
  return 0
}

export function resetClientCloudCircuit(): void {
  clientCloudPausedUntil = 0
}

export interface ReaderScanData {
  htmlTables: string[]
  markdown: string
}

export interface ReaderProvenance {
  reader: DocumentReader
  fallbackReason?: FallbackReason
}

export interface ReaderRoutingOutcome extends ReaderScanData, ReaderProvenance {}

export interface ReadDocumentWithRoutingOptions {
  file: File
  mode: ReaderMode
  isAndroid: boolean
  isOnline?: boolean
  signal?: AbortSignal
  runIndra: (file: File, signal?: AbortSignal) => Promise<IndraScanResult | ReaderScanData>
  runCloud: (file: File, signal?: AbortSignal) => Promise<ReaderScanData>
  onFallback?: (reason: FallbackReason) => void
}

export function isImageFile(file: File): boolean {
  const rawType = file.type.trim().toLowerCase()
  const type = rawType === 'image/jpg' ? 'image/jpeg' : rawType
  if (type && type !== 'application/octet-stream') {
    return type === 'image/jpeg' || type === 'image/png' || type === 'image/webp'
  }
  return /\.(jpe?g|png|webp)$/i.test(file.name)
}

function abortError(): Error {
  const error = new Error('Reading cancelled.')
  error.name = 'AbortError'
  return error
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError()
}

function errorName(error: unknown): string {
  if (!error || typeof error !== 'object') return ''
  const name = (error as { name?: unknown }).name
  return typeof name === 'string' ? name : ''
}

function errorCode(error: unknown): string {
  if (!error || typeof error !== 'object') return ''
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : ''
}

function isAbortFailure(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true
  if (!error || typeof error !== 'object') return false
  const name = errorName(error)
  const code = errorCode(error)
  return name === 'AbortError' || name === 'APIUserAbortError' || code === 'ABORT_ERR' || code === 'cancelled'
}

function rethrowAbort(error: unknown, signal?: AbortSignal): never {
  if (error && typeof error === 'object' && (errorName(error) === 'AbortError' || errorName(error) === 'APIUserAbortError' || errorCode(error) === 'ABORT_ERR')) {
    throw error
  }
  const message = error instanceof Error ? error.message : ''
  if (signal?.aborted || errorCode(error) === 'cancelled' || message === 'Reading cancelled.') {
    throw abortError()
  }
  throw error
}

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = errorName(error)
  const code = errorCode(error)
  return name === 'TimeoutError' || code === 'ETIMEDOUT' || code === 'timeout' || code === 'cloud_timeout'
}

function isNetworkError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = errorName(error)
  const code = errorCode(error)
  return (
    name === 'TypeError' ||
    code === 'offline' ||
    code === 'network_error' ||
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN'
  )
}

function offlineError(): CloudReaderError {
  return new CloudReaderError(ERROR_MESSAGES.offline, {
    code: 'offline',
    retryable: true,
    fallbackToIndra: false,
  })
}

function pausedError(pausedUntil: number): CloudReaderError {
  return new CloudReaderError(ERROR_MESSAGES.cloud_credits_exhausted, {
    code: 'cloud_credits_exhausted',
    status: 402,
    retryable: false,
    fallbackToIndra: true,
    pausedUntil,
  })
}

interface CloudFailure {
  error: CloudReaderError
  offline: boolean
  timeout: boolean
}

function toCloudReaderError(error: unknown, timeout: boolean, offline: boolean): CloudReaderError {
  if (error instanceof CloudReaderError) return error

  const record = error && typeof error === 'object' ? (error as Record<string, unknown>) : null
  const code = errorCode(error)

  if (record && CLOUD_READER_ERROR_CODES.has(code)) {
    const status = typeof record.status === 'number' && Number.isFinite(record.status) ? record.status : undefined
    const pausedUntil =
      typeof record.pausedUntil === 'number' && Number.isFinite(record.pausedUntil) && record.pausedUntil > 0
        ? record.pausedUntil
        : undefined
    return new CloudReaderError(ERROR_MESSAGES[code], {
      status,
      code,
      retryable:
        typeof record.retryable === 'boolean'
          ? record.retryable
          : code === 'cloud_rate_limited' || code === 'cloud_unavailable',
      fallbackToIndra:
        typeof record.fallbackToIndra === 'boolean'
          ? record.fallbackToIndra
          : code !== 'cancelled',
      pausedUntil,
    })
  }

  if (timeout) {
    return new CloudReaderError(ERROR_MESSAGES.cloud_unavailable, {
      code: 'cloud_unavailable',
      retryable: true,
      fallbackToIndra: true,
    })
  }

  if (offline) return offlineError()

  if (error instanceof Error) {
    const pausedUntil =
      typeof record?.pausedUntil === 'number' && Number.isFinite(record.pausedUntil) && record.pausedUntil > 0
        ? record.pausedUntil
        : undefined
    return new CloudReaderError(error.message?.trim() || ERROR_MESSAGES.cloud_reader_failed, {
      status:
        typeof record?.status === 'number' && Number.isFinite(record.status) ? record.status : undefined,
      code: code || 'cloud_reader_failed',
      retryable: typeof record?.retryable === 'boolean' ? record.retryable : false,
      fallbackToIndra: typeof record?.fallbackToIndra === 'boolean' ? record.fallbackToIndra : false,
      pausedUntil,
    })
  }

  return new CloudReaderError(ERROR_MESSAGES.cloud_reader_failed, {
    code: 'cloud_reader_failed',
    retryable: false,
    fallbackToIndra: false,
  })
}

function analyzeCloudFailure(error: unknown): CloudFailure {
  const timeout = isTimeoutError(error)
  const offline = !timeout && isNetworkError(error)
  const converted = toCloudReaderError(error, timeout, offline)
  if (converted.pausedUntil) noteCloudPausedUntil(converted.pausedUntil)
  return { error: converted, offline, timeout }
}

function fallbackReasonFor(failure: CloudFailure, pausedNow: boolean): FallbackReason {
  if (failure.offline) return 'offline'
  if (failure.timeout) return 'cloud_unavailable'
  if (failure.error.code === 'cloud_credits_exhausted' || pausedNow) return 'cloud_credits_exhausted'
  if (failure.error.code === 'cloud_rate_limited') return 'cloud_rate_limited'
  if (failure.error.code === 'cloud_paused') return 'cloud_paused'
  return 'cloud_unavailable'
}

function toOutcome(data: ReaderScanData, reader: DocumentReader, fallbackReason?: FallbackReason): ReaderRoutingOutcome {
  return {
    htmlTables: Array.isArray(data.htmlTables) ? data.htmlTables : [],
    markdown: reader === 'llamaparse' && typeof data.markdown === 'string' ? data.markdown : '',
    reader,
    ...(fallbackReason ? { fallbackReason } : {}),
  }
}

async function runIndraOutcome(
  options: ReadDocumentWithRoutingOptions,
  fallbackReason?: FallbackReason,
): Promise<ReaderRoutingOutcome> {
  const { file, signal, runIndra, onFallback } = options
  throwIfAborted(signal)
  if (fallbackReason) onFallback?.(fallbackReason)
  throwIfAborted(signal)
  try {
    const data = await runIndra(file, signal)
    throwIfAborted(signal)
    return toOutcome(data, 'indra', fallbackReason)
  } catch (error) {
    if (isAbortFailure(error, signal)) rethrowAbort(error, signal)
    throw error
  }
}

async function runCloudOutcome(
  options: ReadDocumentWithRoutingOptions,
): Promise<ReaderRoutingOutcome> {
  const { file, signal, runCloud } = options
  throwIfAborted(signal)
  try {
    const data = await runCloud(file, signal)
    throwIfAborted(signal)
    return toOutcome(data, 'llamaparse')
  } catch (error) {
    if (isAbortFailure(error, signal)) rethrowAbort(error, signal)
    const failure = analyzeCloudFailure(error)
    throw failure.error
  }
}

async function readCloudThenIndraForImage(
  options: ReadDocumentWithRoutingOptions,
  isOnline: boolean,
  skipPausedReason: FallbackReason,
): Promise<ReaderRoutingOutcome> {
  const { file, signal, runCloud } = options
  throwIfAborted(signal)
  if (!isOnline) return runIndraOutcome(options, 'offline')
  if (getClientCloudPausedUntil() > 0) return runIndraOutcome(options, skipPausedReason)

  try {
    const data = await runCloud(file, signal)
    throwIfAborted(signal)
    return toOutcome(data, 'llamaparse')
  } catch (error) {
    if (isAbortFailure(error, signal)) rethrowAbort(error, signal)
    const failure = analyzeCloudFailure(error)
    const pausedNow = getClientCloudPausedUntil() > 0
    const canFallback = failure.offline || failure.timeout || pausedNow || failure.error.fallbackToIndra
    if (!canFallback) throw failure.error
    return runIndraOutcome(options, fallbackReasonFor(failure, pausedNow))
  }
}

export async function readDocumentWithRouting(
  options: ReadDocumentWithRoutingOptions,
): Promise<ReaderRoutingOutcome> {
  const { file, mode, isAndroid, isOnline = true, signal } = options
  throwIfAborted(signal)

  if (!isAndroid) {
    if (!isOnline) throw offlineError()
    const pausedUntil = getClientCloudPausedUntil()
    if (pausedUntil > 0) throw pausedError(pausedUntil)
    return runCloudOutcome(options)
  }

  if (mode === 'on-device') {
    if (!isImageFile(file)) {
      throw new Error('On-device reading supports JPG, PNG or WebP images. Choose Cloud or Auto for PDFs.')
    }
    return runIndraOutcome(options)
  }

  if (mode === 'auto' && isImageFile(file)) {
    return readCloudThenIndraForImage(options, isOnline, 'cloud_credits_exhausted')
  }

  if (mode === 'cloud' && isImageFile(file)) {
    return readCloudThenIndraForImage(options, isOnline, 'cloud_paused')
  }

  // PDFs (and any cloud-only document): cloud only, never Indra.
  if (!isOnline) throw offlineError()
  const pausedUntil = getClientCloudPausedUntil()
  if (pausedUntil > 0) throw pausedError(pausedUntil)
  return runCloudOutcome(options)
}
