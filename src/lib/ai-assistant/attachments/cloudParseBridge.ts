/**
 * Client bridge to the server-side LlamaParse Cloud Document Reader.
 *
 * Never falls back to the on-device Indra reader and never falls back from
 * Indra to this bridge. Rejects unsupported or oversized files before upload.
 */

import { getBoluAccessToken, refreshBoluSessionOnce } from '../bolu-session-refresh'
import * as nativeCapacitor from '@/lib/native/capacitor'
import type { IndraScanResult } from './indraBridge'
import {
  CLOUD_READER_ERROR_CODES,
  CloudReaderError,
  cloudReaderErrorMessage,
  noteCloudPausedUntil,
} from './readerRouter'

const DEFAULT_NATIVE_API_URL = 'https://bourxe-api.cloudzyro.app'

export const CLOUD_READER_ALLOWED_MIME = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
])

export const CLOUD_READER_MAX_BYTES = 10 * 1024 * 1024

export interface CloudParseOptions {
  signal?: AbortSignal
  tenantId?: string | null
}

export type CloudParseResult = Pick<IndraScanResult, 'htmlTables' | 'markdown'>

export function validateCloudReaderFile(file: File): string | null {
  const rawType = file.type.trim().toLowerCase()
  const type = rawType === 'image/jpg' ? 'image/jpeg' : rawType
  const hasKnownType = Boolean(type) && type !== 'application/octet-stream'
  const hasAllowedExtension = /\.(pdf|jpe?g|png|webp)$/i.test(file.name)
  if (hasKnownType ? !CLOUD_READER_ALLOWED_MIME.has(type) : !hasAllowedExtension) {
    return 'Choose a PDF, JPG, PNG or WebP document.'
  }
  if (file.size > CLOUD_READER_MAX_BYTES) {
    return 'The document is larger than the 10 MB limit.'
  }
  return null
}

function parseErrorResponse(payload: unknown, status: number): CloudReaderError {
  const result = (payload && typeof payload === 'object' ? payload : {}) as {
    error?: unknown
    code?: unknown
    retryable?: unknown
    fallbackToIndra?: unknown
    pausedUntil?: unknown
  }
  const rawError = typeof result.error === 'string' ? result.error : ''
  const rawCode = typeof result.code === 'string' ? result.code : ''
  const code = CLOUD_READER_ERROR_CODES.has(rawError)
    ? rawError
    : rawCode || `http_${status}`
  const message =
    cloudReaderErrorMessage(code) ||
    rawError ||
    'Cloud Reader could not read this document. Please try again.'
  const pausedUntil =
    typeof result.pausedUntil === 'number' && Number.isFinite(result.pausedUntil) && result.pausedUntil > 0
      ? result.pausedUntil
      : undefined
  if (pausedUntil) noteCloudPausedUntil(pausedUntil)
  return new CloudReaderError(message, {
    status,
    code,
    retryable: typeof result.retryable === 'boolean' ? result.retryable : false,
    fallbackToIndra: typeof result.fallbackToIndra === 'boolean' ? result.fallbackToIndra : false,
    pausedUntil,
  })
}

async function parse(file: File, options: CloudParseOptions = {}): Promise<CloudParseResult> {
  const validationError = validateCloudReaderFile(file)
  if (validationError) throw new Error(validationError)

  const accessToken = await getBoluAccessToken()
  if (!accessToken) throw new Error('Sign in to use Bolu.')

  const envBase = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '')
  const isNative = typeof nativeCapacitor.isNativePlatform === 'function' && nativeCapacitor.isNativePlatform()
  const apiBase = envBase || (isNative ? DEFAULT_NATIVE_API_URL : '')
  const url = `${apiBase}/api/bolu-parse`
  const tenantId = options.tenantId?.trim()

  const buildInit = (token: string): RequestInit => {
    const form = new FormData()
    form.append('file', file, file.name || 'document')
    if (tenantId) form.append('tenantId', tenantId)
    return {
      method: 'POST',
      credentials: 'include',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      signal: options.signal,
    }
  }

  let response = await fetch(url, buildInit(accessToken))

  if (response.status === 401) {
    const refreshedToken = await refreshBoluSessionOnce()
    if (refreshedToken) {
      response = await fetch(url, buildInit(refreshedToken))
    }
  }

  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw parseErrorResponse(payload, response.status)
  }

  const payload = (await response.json().catch(() => null)) as {
    markdown?: unknown
    htmlTables?: unknown
  } | null
  const markdown = typeof payload?.markdown === 'string' ? payload.markdown : ''
  const htmlTables = Array.isArray(payload?.htmlTables)
    ? payload.htmlTables.filter((table): table is string => typeof table === 'string')
    : []
  return { htmlTables, markdown }
}

export const cloudParseBridge = { parse }
