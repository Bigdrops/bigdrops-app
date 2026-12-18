/**
 * Server-only LlamaParse Cloud Document Reader.
 *
 * Never import this module from src/. The API key is read on the server at call
 * time and never returned to clients. Local buffers are wiped in finally, and
 * remote parse jobs/files are cancelled/deleted best-effort after extraction.
 * Raw document text and bytes are never logged.
 *
 * The credit circuit breaker is in-memory and single-instance only.
 */

import { LlamaCloud, toFile } from '@llamaindex/llama-cloud'

export type CloudReaderTier = 'fast' | 'cost_effective' | 'agentic' | 'agentic_plus'

export const CLOUD_READER_ALLOWED_MIME = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
])

export const CLOUD_READER_MAX_BYTES = 10 * 1024 * 1024
export const CLOUD_READER_DEFAULT_MAX_PAGES = 20
export const CLOUD_READER_DEFAULT_TIER: CloudReaderTier = 'cost_effective'
export const CLOUD_READER_DEFAULT_VERSION = 'latest'
export const CLOUD_READER_DEFAULT_COOLDOWN_MS = 30 * 60 * 1000
export const CLOUD_READER_SDK_MAX_RETRIES = 1
export const CLOUD_READER_SDK_TIMEOUT_MS = 30_000

const VALID_TIERS: CloudReaderTier[] = ['fast', 'cost_effective', 'agentic', 'agentic_plus']
const HTML_TABLE_PATTERN = /<table\b[^>]*>[\s\S]*?<\/table>/gi

export type CloudReaderErrorCode =
  | 'cloud_credits_exhausted'
  | 'cloud_storage_limit'
  | 'cloud_rate_limited'
  | 'cloud_unavailable'
  | 'cloud_reader_unconfigured'
  | 'cloud_reader_failed'
  | 'cancelled'

export interface CloudReaderErrorPayload {
  error: CloudReaderErrorCode
  retryable: boolean
  fallbackToIndra: boolean
  pausedUntil?: number
}

export interface ClassifiedCloudReaderError {
  status: number
  payload: CloudReaderErrorPayload
}

export interface LlamaParseResult {
  markdown: string
  htmlTables: string[]
  pages: number
  tier: CloudReaderTier
}

export interface ParseCloudDocumentInput {
  buffer: Uint8Array
  fileName: string
  mimeType: string
  signal?: AbortSignal
}

let cloudPausedUntil = 0

export function resolveCloudReaderTier(raw = process.env.LLAMA_CLOUD_TIER): CloudReaderTier {
  const value = raw?.trim().toLowerCase()
  if (value && (VALID_TIERS as string[]).includes(value)) return value as CloudReaderTier
  return CLOUD_READER_DEFAULT_TIER
}

export function resolveCloudReaderMaxPages(raw = process.env.LLAMA_CLOUD_MAX_PAGES): number {
  const parsed = raw ? Number(raw) : NaN
  if (!Number.isFinite(parsed) || parsed < 1) return CLOUD_READER_DEFAULT_MAX_PAGES
  return Math.min(Math.floor(parsed), 100)
}

export function resolveCloudReaderVersion(raw = process.env.LLAMA_CLOUD_VERSION): string {
  return raw?.trim() || CLOUD_READER_DEFAULT_VERSION
}

export function resolveCloudReaderCooldownMs(raw = process.env.LLAMA_CLOUD_COOLDOWN_MS): number {
  const parsed = raw ? Number(raw) : NaN
  if (!Number.isFinite(parsed) || parsed < 0) return CLOUD_READER_DEFAULT_COOLDOWN_MS
  return Math.min(Math.floor(parsed), 24 * 60 * 60 * 1000)
}

export function getCloudReaderPausedUntil(now = Date.now()): number {
  if (cloudPausedUntil === 0) return 0
  if (now < cloudPausedUntil) return cloudPausedUntil
  cloudPausedUntil = 0
  return 0
}

export function resetCloudReaderCircuitState(): void {
  cloudPausedUntil = 0
}

export function extractHtmlTables(markdown: string): string[] {
  return markdown.match(HTML_TABLE_PATTERN) ?? []
}

interface MarkdownPageLike {
  success?: boolean
  markdown?: string
}

interface ParseResultLike {
  markdown?: { pages?: MarkdownPageLike[] } | null
  markdown_full?: string | null
}

function extractMarkdown(result: ParseResultLike): { markdown: string; pages: number } {
  const pages = Array.isArray(result.markdown?.pages) ? result.markdown.pages : []
  const parts: string[] = []
  for (const page of pages) {
    if (page && page.success !== false && typeof page.markdown === 'string') {
      parts.push(page.markdown)
    }
  }
  if (parts.length > 0) return { markdown: parts.join('\n\n'), pages: pages.length }
  if (typeof result.markdown_full === 'string') {
    return { markdown: result.markdown_full, pages: pages.length }
  }
  return { markdown: '', pages: pages.length }
}

function abortError(): Error {
  const error = new Error('Reading cancelled.')
  error.name = 'AbortError'
  return error
}

function unconfiguredError(): Error & { code: string } {
  const error = new Error('cloud_reader_unconfigured') as Error & { code: string }
  error.code = 'cloud_reader_unconfigured'
  return error
}

function collectErrorText(error: unknown, depth = 0, seen = new Set<unknown>()): string {
  if (error == null) return ''
  if (typeof error === 'string') return error
  if (typeof error !== 'object' || depth > 3 || seen.has(error)) return ''
  seen.add(error)
  const record = error as Record<string, unknown>
  const parts: string[] = []
  for (const key of ['message', 'error', 'detail', 'code', 'name']) {
    const value = record[key]
    if (typeof value === 'string') parts.push(value)
    else if (value && typeof value === 'object') parts.push(collectErrorText(value, depth + 1, seen))
  }
  return parts.join(' ')
}

function errorStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null
  const status = (error as { status?: unknown }).status
  return typeof status === 'number' && Number.isFinite(status) ? status : null
}

function isAbortFailure(error: unknown, text: string): boolean {
  const name = error instanceof Error ? error.name : ''
  return name === 'AbortError' || name === 'APIUserAbortError' || text.includes('Reading cancelled.')
}

/**
 * Maps a provider failure to a structured HTTP status and safe client payload.
 * Never returns or logs provider messages, document text, or secrets.
 */
export function classifyLlamaParseError(error: unknown, now = Date.now()): ClassifiedCloudReaderError {
  const text = collectErrorText(error)
  if (isAbortFailure(error, text)) {
    return {
      status: 499,
      payload: { error: 'cancelled', retryable: false, fallbackToIndra: false },
    }
  }

  if ((error as { code?: unknown } | null)?.code === 'cloud_reader_unconfigured') {
    return {
      status: 503,
      payload: { error: 'cloud_reader_unconfigured', retryable: false, fallbackToIndra: true },
    }
  }

  const status = errorStatus(error)
  if (status === 401 || status === 403) {
    return {
      status: 503,
      payload: { error: 'cloud_reader_unconfigured', retryable: false, fallbackToIndra: true },
    }
  }

  if (status === 402) {
    const creditSignal = /\bcredits?\b|\bquota\b|credit limit/i.test(text)
    const storageSignal = /\bstorage\b|\bfiles?\b|\bdirector(?:y|ies)\b|\bupload\b/i.test(text)
    if (storageSignal && !creditSignal) {
      return {
        status: 402,
        payload: { error: 'cloud_storage_limit', retryable: false, fallbackToIndra: true },
      }
    }
    cloudPausedUntil = now + resolveCloudReaderCooldownMs()
    return {
      status: 402,
      payload: {
        error: 'cloud_credits_exhausted',
        retryable: false,
        fallbackToIndra: true,
        pausedUntil: cloudPausedUntil,
      },
    }
  }

  if (status === 429) {
    return {
      status: 429,
      payload: { error: 'cloud_rate_limited', retryable: true, fallbackToIndra: true },
    }
  }

  if (status !== null && status >= 500) {
    return {
      status: 502,
      payload: { error: 'cloud_unavailable', retryable: true, fallbackToIndra: true },
    }
  }

  if (status !== null && status >= 400) {
    return {
      status: 502,
      payload: { error: 'cloud_reader_failed', retryable: false, fallbackToIndra: true },
    }
  }

  return {
    status: 502,
    payload: { error: 'cloud_unavailable', retryable: true, fallbackToIndra: true },
  }
}

export async function parseCloudDocument(input: ParseCloudDocumentInput): Promise<LlamaParseResult> {
  const apiKey = process.env.LLAMA_CLOUD_API_KEY?.trim()
  if (!apiKey) throw unconfiguredError()

  const tier = resolveCloudReaderTier()
  const maxPages = resolveCloudReaderMaxPages()
  const version = resolveCloudReaderVersion()

  let client: LlamaCloud | null = null
  let fileId: string | null = null
  let jobId: string | null = null
  let jobTerminal = false

  try {
    if (input.signal?.aborted) throw abortError()
    client = new LlamaCloud({
      apiKey,
      maxRetries: CLOUD_READER_SDK_MAX_RETRIES,
      timeout: CLOUD_READER_SDK_TIMEOUT_MS,
    })
    const uploadFile = await toFile(input.buffer, input.fileName, { type: input.mimeType })

    const uploaded = await client.files.create({ file: uploadFile, purpose: 'parse' }, { signal: input.signal })
    fileId = uploaded.id

    const created = await client.parsing.create(
      {
        file_id: uploaded.id,
        tier,
        version,
        output_options: {
          markdown: {
            tables: { output_tables_as_markdown: true, merge_continued_tables: true },
          },
        },
        page_ranges: { max_pages: maxPages },
      },
      { signal: input.signal },
    )
    jobId = created.id

    const result = await client.parsing.waitForCompletion(
      jobId,
      { expand: ['markdown'] },
      { signal: input.signal, timeout: 120 },
    )
    jobTerminal = true
    const extracted = extractMarkdown(result as ParseResultLike)
    return {
      markdown: extracted.markdown,
      htmlTables: extractHtmlTables(extracted.markdown),
      pages: extracted.pages,
      tier,
    }
  } finally {
    input.buffer.fill(0)
    if (client) {
      if (jobId) {
        if (!jobTerminal) {
          try {
            await client.parsing.cancel(jobId)
          } catch {
            // The job may already be terminal or deleted.
          }
        }
        try {
          await client.parsing.delete(jobId)
        } catch {
          // Best-effort cleanup; the job may still be cancelling or already deleted.
        }
      }
      if (fileId) {
        try {
          await client.files.delete(fileId)
        } catch {
          // Best-effort cleanup of the uploaded temporary file.
        }
      }
    }
  }
}
