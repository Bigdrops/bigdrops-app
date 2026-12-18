/**
 * Bolu Cloud Document Reader endpoint (server-only).
 *
 * Accepts one PDF/JPG/PNG/WebP upload from an authenticated user, extracts
 * Markdown with LlamaParse, and returns `{ markdown, htmlTables }` for the
 * client-side confirmation table. Nothing is persisted, and the API key never
 * leaves the server.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getRequestHeader } from '../src/lib/ai-assistant/bolu-auth.js'
import {
  CLOUD_READER_ALLOWED_MIME,
  CLOUD_READER_MAX_BYTES,
  classifyLlamaParseError,
  getCloudReaderPausedUntil,
  parseCloudDocument,
} from './_lib/llamaParse.js'

function jsonError(message: string, status: number, code?: string) {
  return Response.json(code ? { error: message, code } : { error: message }, { status })
}

async function resolveUser(request: Request) {
  const authorization = getRequestHeader(request, 'authorization')
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY
  if (!token || !url || !anonKey) return null
  const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await client.auth.getUser(token)
  if (error || !data.user) return null
  return data.user
}

function getAdminClient(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) return null
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

async function resolveVerifiedTenantId(
  adminClient: SupabaseClient,
  tenantId: string,
  userId: string,
): Promise<string | null> {
  try {
    const { data: entity } = await adminClient
      .from('entities')
      .select('id, workspace_id')
      .eq('id', tenantId)
      .maybeSingle()
    if (!entity) return null
    const { data: isMember } = await adminClient.rpc('is_workspace_member', {
      p_workspace_id: entity.workspace_id,
      p_user_id: userId,
    })
    return isMember ? tenantId : null
  } catch {
    return null
  }
}

function mimeFromFileName(name: string): string | null {
  const lower = name.toLowerCase()
  if (lower.endsWith('.pdf')) return 'application/pdf'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  return null
}

function resolveMimeType(rawType: string, fileName: string): string | null {
  const normalized = rawType.trim().toLowerCase()
  if (normalized === 'image/jpg') return 'image/jpeg'
  if (normalized && normalized !== 'application/octet-stream') return normalized
  return mimeFromFileName(fileName)
}

function isBlobLike(value: unknown): value is Blob & { name?: string } {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.size === 'number' &&
    typeof candidate.type === 'string' &&
    typeof candidate.arrayBuffer === 'function'
  )
}

export async function POST(request: Request): Promise<Response> {
  if (request.method !== 'POST') return jsonError('Method not allowed.', 405)

  const user = await resolveUser(request)
  if (!user) return jsonError('Sign in to use Bolu.', 401)

  const contentType = getRequestHeader(request, 'content-type') ?? ''
  if (!/multipart\/form-data/i.test(contentType)) {
    return jsonError('Send the document as multipart form data.', 400, 'invalid_request')
  }

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return jsonError('Invalid request body.', 400)
  }

  const fileEntry = form.get('file')
  if (!isBlobLike(fileEntry)) {
    return jsonError('Choose a PDF, JPG, PNG or WebP document.', 400, 'missing_file')
  }

  const rawName = typeof fileEntry.name === 'string' && fileEntry.name.trim() ? fileEntry.name.trim() : 'document'
  const fileName = rawName.slice(0, 200)
  const mimeType = resolveMimeType(fileEntry.type, fileName)

  if (!mimeType || !CLOUD_READER_ALLOWED_MIME.has(mimeType)) {
    return jsonError('Choose a PDF, JPG, PNG or WebP document.', 415, 'unsupported_media_type')
  }
  if (fileEntry.size <= 0) {
    return jsonError('The selected file is empty.', 400, 'empty_file')
  }
  if (fileEntry.size > CLOUD_READER_MAX_BYTES) {
    return jsonError('The document is larger than the 10 MB limit.', 413, 'payload_too_large')
  }

  const tenantEntry = form.get('tenantId')
  if (typeof tenantEntry === 'string' && tenantEntry.trim()) {
    const adminClient = getAdminClient()
    const verified = adminClient
      ? await resolveVerifiedTenantId(adminClient, tenantEntry.trim(), user.id)
      : null
    if (!verified) return jsonError('You do not have access to this workspace.', 403, 'tenant_forbidden')
  }

  if (!process.env.LLAMA_CLOUD_API_KEY?.trim()) {
    return Response.json(
      { error: 'cloud_reader_unconfigured', retryable: false, fallbackToIndra: true },
      { status: 503 },
    )
  }

  const pausedUntil = getCloudReaderPausedUntil()
  if (pausedUntil > 0) {
    return Response.json(
      {
        error: 'cloud_credits_exhausted',
        retryable: false,
        fallbackToIndra: true,
        pausedUntil,
      },
      { status: 402 },
    )
  }

  const buffer = new Uint8Array(await fileEntry.arrayBuffer())
  if (buffer.byteLength > CLOUD_READER_MAX_BYTES) {
    buffer.fill(0)
    return jsonError('The document is larger than the 10 MB limit.', 413, 'payload_too_large')
  }

  try {
    const parsed = await parseCloudDocument({ buffer, fileName, mimeType, signal: request.signal })
    return Response.json({
      markdown: parsed.markdown,
      htmlTables: parsed.htmlTables,
      pages: parsed.pages,
      tier: parsed.tier,
    })
  } catch (error) {
    if (buffer.byteLength > 0) buffer.fill(0)
    if (request.signal.aborted) {
      const cancelled = classifyLlamaParseError(new DOMException('Reading cancelled.', 'AbortError'))
      return Response.json(cancelled.payload, { status: cancelled.status })
    }
    const classified = classifyLlamaParseError(error)
    console.error(`[bolu-parse] Cloud Reader failed: ${classified.payload.error}`)
    return Response.json(classified.payload, { status: classified.status })
  }
}
