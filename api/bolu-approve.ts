/**
 * Bolu Gate 1 Approval Route (server-only).
 *
 * Issues a server-signed approval token for the exact proposal version and
 * content hash the user reviewed. The token is the durable proof that Gate 1
 * happened; a client-edited proposal_payload cannot mint one.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getRequestHeader } from '../src/lib/ai-assistant/bolu-auth.js'
import {
  approveBoluProposal,
  isProposalStale,
  type BoluProposal,
} from '../src/lib/ai-assistant/bolu-operations.js'
import {
  hasValidGate1Approval,
  proposalContentHash,
} from '../src/lib/ai-assistant/bolu-proposal-integrity.js'
import {
  BOLU_APPROVAL_GATE,
  signApprovalToken,
  type BoluApprovalTokenPayload,
} from '../src/lib/ai-assistant/bolu-approval-token.js'

interface ResolvedAuth {
  user: { id: string; email?: string | null }
  token: string
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

async function resolveUser(request: Request): Promise<ResolvedAuth | null> {
  const authorization = getRequestHeader(request, 'authorization')
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY
  if (!token || !url || !anonKey) return null
  try {
    const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data, error } = await client.auth.getUser(token)
    if (error || !data.user) return null
    return { user: { id: data.user.id, email: data.user.email }, token }
  } catch {
    return null
  }
}

function getAdminClient(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) return null
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

function approvalSecret(): string | null {
  const secret = process.env.BOLU_APPROVAL_SECRET
  return typeof secret === 'string' && secret.length > 0 ? secret : null
}

export interface BoluApproveDependencies {
  resolveUser: (request: Request) => Promise<ResolvedAuth | null>
  getAdminClient: () => SupabaseClient | null
}

const defaultBoluApproveDependencies: BoluApproveDependencies = {
  resolveUser,
  getAdminClient,
}

export async function handleBoluApprove(
  request: Request,
  deps: BoluApproveDependencies = defaultBoluApproveDependencies,
): Promise<Response> {
  try {
    const authResult = await deps.resolveUser(request)
    if (!authResult) {
      return jsonResponse({ error: 'Unauthorized. Sign in to approve documents.', code: 'unauthorized' }, 401)
    }
    const { user } = authResult

    const secret = approvalSecret()
    if (!secret) {
      return jsonResponse(
        { error: 'Approval signing is not configured on the server.', code: 'approval_secret_missing' },
        500,
      )
    }

    const adminClient = deps.getAdminClient()
    if (!adminClient) {
      return jsonResponse(
        { error: 'Server configuration error: missing Supabase admin client.', code: 'server_config_missing' },
        500,
      )
    }

    let body: any
    try {
      body = await request.json()
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body.', code: 'bad_request' }, 400)
    }

    const { proposalMessageId, tenantId, entityId } = body || {}
    const targetEntityId = entityId || tenantId
    if (typeof proposalMessageId !== 'string' || !proposalMessageId) {
      return jsonResponse({ error: 'A proposal message id is required.', code: 'missing_proposal' }, 400)
    }
    if (!targetEntityId) {
      return jsonResponse({ error: 'Tenant or entity ID is required.', code: 'missing_tenant' }, 400)
    }

    const { data: messageRow, error: messageError } = await adminClient
      .from('bolu_messages')
      .select('id, tenant_id, conversation_id, proposal_payload, updated_at')
      .eq('id', proposalMessageId)
      .eq('tenant_id', targetEntityId)
      .maybeSingle()

    if (messageError) {
      return jsonResponse(
        { error: `Could not read the proposal record: ${messageError.message}`, code: 'proposal_record_unreadable' },
        500,
      )
    }
    if (!messageRow) {
      return jsonResponse({ error: 'Proposal record not found.', code: 'proposal_record_missing' }, 404)
    }

    // Only the owner of the conversation may approve it.
    const { data: conversation, error: conversationError } = await adminClient
      .from('bolu_conversations')
      .select('id, tenant_id, user_id')
      .eq('id', (messageRow as any).conversation_id)
      .eq('tenant_id', targetEntityId)
      .maybeSingle()

    if (conversationError) {
      return jsonResponse(
        { error: 'Could not verify the conversation owner.', code: 'conversation_unreadable' },
        500,
      )
    }
    if (!conversation || (conversation as any).user_id !== user.id) {
      return jsonResponse({ error: 'Forbidden.', code: 'forbidden' }, 403)
    }

    const stored = (messageRow as any).proposal_payload as BoluProposal | null
    if (!stored) {
      return jsonResponse({ error: 'No proposal is attached to this message.', code: 'proposal_missing' }, 409)
    }
    if (typeof stored.proposalVersion !== 'number' || !stored.contentHash) {
      return jsonResponse(
        { error: 'The proposal has no version. Ask Bolu to prepare it again.', code: 'proposal_integrity_missing' },
        409,
      )
    }
    if (proposalContentHash(stored) !== stored.contentHash) {
      return jsonResponse(
        { error: 'The proposal content does not match its recorded hash.', code: 'proposal_integrity_invalid' },
        409,
      )
    }
    if (stored.status !== 'pending_approval') {
      return jsonResponse(
        { error: 'The proposal is not awaiting Gate 1 review.', code: 'gate1_not_pending' },
        409,
      )
    }
    if (isProposalStale(stored)) {
      return jsonResponse({ error: 'The proposal has expired.', code: 'proposal_expired' }, 409)
    }

    const approved = approveBoluProposal(stored)
    if (!hasValidGate1Approval(approved)) {
      return jsonResponse(
        { error: 'Gate 1 approval could not be recorded.', code: 'gate1_not_recorded' },
        409,
      )
    }

    const jti = crypto.randomUUID()
    const expiresAtSeconds = Math.floor(new Date(approved.expiresAt).getTime() / 1000)
    const nowSeconds = Math.floor(Date.now() / 1000)
    if (!Number.isFinite(expiresAtSeconds) || expiresAtSeconds <= nowSeconds) {
      return jsonResponse({ error: 'The proposal has expired.', code: 'proposal_expired' }, 409)
    }

    const payload: BoluApprovalTokenPayload = {
      v: 1,
      jti,
      proposalId: (messageRow as any).id,
      proposalVersion: approved.proposalVersion!,
      contentHash: approved.contentHash!,
      gate: BOLU_APPROVAL_GATE,
      userId: user.id,
      iat: nowSeconds,
      exp: expiresAtSeconds,
    }
    const token = await signApprovalToken(payload, secret)
    const approvedWithToken: BoluProposal = { ...approved, approvalTokenId: jti }

    const { data: updatedRows, error: updateError } = await adminClient
      .from('bolu_messages')
      .update({ proposal_payload: approvedWithToken, updated_at: new Date().toISOString() })
      .eq('id', (messageRow as any).id)
      .eq('tenant_id', targetEntityId)
      .eq('updated_at', (messageRow as any).updated_at)
      .select('id')

    if (updateError) {
      return jsonResponse({ error: updateError.message, code: 'approval_write_failed' }, 500)
    }
    if (!Array.isArray(updatedRows) || updatedRows.length !== 1) {
      return jsonResponse(
        { error: 'The proposal changed while it was being approved. Review it again.', code: 'proposal_changed' },
        409,
      )
    }

    return jsonResponse({ proposal: approvedWithToken, token }, 200)
  } catch {
    return jsonResponse({ error: 'Internal Server Error', code: 'internal_error' }, 500)
  }
}

/** Production entry point. */
export async function POST(request: Request): Promise<Response> {
  return handleBoluApprove(request)
}
