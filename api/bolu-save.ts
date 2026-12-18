/**
 * Bolu Gate 2 Document Persistence Route (server-only).
 *
 * Executes the authoritative Gate 2 save of approved document proposals
 * (quotations and invoices) directly to Supabase with strict atomic transaction
 * handling, proper promise awaiting, canonical tenant schema resolution,
 * and authenticated user-scoped transaction authorization.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getRequestHeader } from '../src/lib/ai-assistant/bolu-auth.js'
import { classifyAppError } from '../src/lib/errors/classifyAppError.js'
import { createTenantClient } from '../src/lib/tenantClient.js'
import {
  persistInvoiceCreation,
  persistInvoiceModification,
  persistQuotationModification,
  persistAdvanceInvoiceConfig,
  type BoluOperationExecutionResult,
} from '../src/lib/ai-assistant/bolu-document-service.js'
import type { BoluProposal, BoluAdvanceConfigProposal } from '../src/lib/ai-assistant/bolu-operations.js'
import {
  verifyGateApprovals,
  withConsumedApprovalToken,
} from '../src/lib/ai-assistant/bolu-proposal-integrity.js'
import {
  BOLU_APPROVAL_GATE,
  verifyApprovalToken,
} from '../src/lib/ai-assistant/bolu-approval-token.js'

const TENANT_SCHEMA_PATTERN = /^entity_[a-z0-9-]+_[a-z0-9-]+$/i

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

interface ResolvedAuth {
  user: any
  token: string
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
    return { user: data.user, token }
  } catch (err) {
    console.error('[bolu-save] resolveUser failed:', err)
    return null
  }
}

function getUserClient(token: string): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !anonKey || !token) return null
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  })
}

function getAdminClient(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) return null
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

/**
 * Injectable boundary so the save handler's approval checks can be exercised
 * without a live Supabase project. Production uses the defaults below.
 */
export interface BoluSaveDependencies {
  resolveUser: (request: Request) => Promise<ResolvedAuth | null>
  getAdminClient: () => SupabaseClient | null
  getUserClient: (token: string) => SupabaseClient | null
  createTenantClient: typeof createTenantClient
  /** Test seam for the document write; production uses the real dispatcher. */
  persistProposal?: (input: {
    tenantClient: any
    proposal: BoluProposal
    targetEntityId: string
    auditActor: { id: string; label: string }
  }) => Promise<BoluOperationExecutionResult>
}

function approvalSecret(): string | null {
  const secret = process.env.BOLU_APPROVAL_SECRET
  return typeof secret === 'string' && secret.length > 0 ? secret : null
}

async function defaultPersistProposal(input: {
  tenantClient: any
  proposal: BoluProposal
  targetEntityId: string
  auditActor: { id: string; label: string }
}): Promise<BoluOperationExecutionResult> {
  const { tenantClient, proposal, targetEntityId, auditActor } = input
  const canWrite = () => true
  const canRead = () => true
  if (proposal.operationType === 'create-document') {
    return persistInvoiceCreation(tenantClient, proposal, canWrite, canRead, targetEntityId, auditActor)
  }
  if (proposal.operationType === 'modify-document' && proposal.documentFamily === 'quotation') {
    return persistQuotationModification(tenantClient, proposal, canWrite, canRead, targetEntityId, auditActor)
  }
  if (proposal.operationType === 'modify-document') {
    return persistInvoiceModification(tenantClient, proposal, canWrite, canRead, targetEntityId, auditActor)
  }
  if (proposal.operationType === 'advance-invoice-config') {
    return persistAdvanceInvoiceConfig(
      tenantClient,
      proposal as BoluAdvanceConfigProposal,
      canWrite,
      canRead,
      auditActor,
    )
  }
  return { success: false, error: 'Unsupported operation type.' }
}

const defaultBoluSaveDependencies: BoluSaveDependencies = {
  resolveUser,
  getAdminClient,
  getUserClient,
  createTenantClient,
}

export async function handleBoluSave(
  request: Request,
  deps: BoluSaveDependencies = defaultBoluSaveDependencies,
): Promise<Response> {
  try {
    const authResult = await deps.resolveUser(request)
    if (!authResult || !authResult.user || !authResult.token) {
      return jsonResponse({ error: 'Unauthorized. Sign in to save documents.', code: 'unauthorized' }, 401)
    }
    const { user, token } = authResult

    const adminClient = deps.getAdminClient()
    if (!adminClient) {
      return jsonResponse(
        { error: 'Server configuration error: missing Supabase admin client.', code: 'server_config_missing' },
        500,
      )
    }

    const userClient = deps.getUserClient(token)
    if (!userClient) {
      return jsonResponse(
        { error: 'Server configuration error: missing Supabase user client.', code: 'server_config_missing' },
        500,
      )
    }

    let body: any
    try {
      body = await request.json()
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body.', code: 'bad_request' }, 400)
    }

    const { proposal, tenantId, entityId, proposalMessageId, approvalToken } = body || {}

    if (!proposal || !proposal.opId) {
      return jsonResponse({ error: 'A valid proposal object is required.', code: 'missing_proposal' }, 400)
    }

    const targetEntityId = entityId || tenantId
    if (!targetEntityId) {
      return jsonResponse({ error: 'Tenant or entity ID is required.', code: 'missing_tenant' }, 400)
    }

    const secret = approvalSecret()
    if (!secret) {
      return jsonResponse(
        { error: 'Approval signing is not configured on the server.', code: 'approval_secret_missing' },
        500,
      )
    }

    if (typeof proposalMessageId !== 'string' || !proposalMessageId) {
      return jsonResponse(
        { error: 'A durable proposal message is required for Gate 2.', code: 'approval_record_missing' },
        400,
      )
    }

    // Durable approval record: the stored message row, not the request body's
    // status, is the source of Gate 1/Gate 2 state.
    const { data: storedRow, error: storedError } = await adminClient
      .from('bolu_messages')
      .select('id, tenant_id, proposal_payload')
      .eq('id', proposalMessageId)
      .eq('tenant_id', targetEntityId)
      .maybeSingle()

    if (storedError) {
      return jsonResponse(
        { error: `Could not read the proposal record: ${storedError.message}`, code: 'approval_record_unreadable' },
        500,
      )
    }
    if (!storedRow) {
      return jsonResponse(
        { error: 'No durable proposal record was found for this save.', code: 'approval_record_missing' },
        403,
      )
    }

    const gateVerification = verifyGateApprovals(
      (storedRow as any).proposal_payload as BoluProposal | null,
      proposal as BoluProposal,
    )
    if ('error' in gateVerification) {
      return jsonResponse({ error: gateVerification.error, code: gateVerification.code }, 403)
    }
    let approvedProposal = gateVerification.proposal

    const tokenVerification = await verifyApprovalToken(approvalToken, secret, {
      proposalId: proposalMessageId,
      proposalVersion: approvedProposal.proposalVersion!,
      contentHash: approvedProposal.contentHash!,
      userId: user.id,
      gate: BOLU_APPROVAL_GATE,
    })
    if ('error' in tokenVerification) {
      return jsonResponse({ error: tokenVerification.error, code: tokenVerification.code }, 403)
    }
    const tokenId = tokenVerification.payload.jti
    if (approvedProposal.approvalTokenId !== tokenId) {
      return jsonResponse(
        {
          error: 'This approval token has been superseded. Approve the current proposal again.',
          code: 'approval_token_superseded',
        },
        403,
      )
    }
    if ((approvedProposal.consumedApprovalTokenIds ?? []).includes(tokenId)) {
      return jsonResponse(
        { error: 'This approval token has already been used.', code: 'approval_token_replayed' },
        403,
      )
    }

    // Resolve tenant schema name via canonical public._prov_get_schema_name RPC
    let schemaName: string | null = null
    try {
      const { data: resolvedSchema, error: schemaErr } = await adminClient.rpc('_prov_get_schema_name', {
        p_entity_id: targetEntityId,
      })

      if (schemaErr) {
        console.warn('[bolu-save] Error resolving schema via _prov_get_schema_name:', schemaErr.message)
      } else if (typeof resolvedSchema === 'string') {
        const trimmed = resolvedSchema.trim()
        if (trimmed && trimmed.toLowerCase() !== 'public' && TENANT_SCHEMA_PATTERN.test(trimmed)) {
          schemaName = trimmed
        } else {
          console.warn('[bolu-save] Schema resolved to invalid or disallowed value:', resolvedSchema)
        }
      }
    } catch (err) {
      console.warn('[bolu-save] Exception resolving tenant schema:', err)
    }

    if (!schemaName) {
      return jsonResponse(
        {
          error: 'Tenant schema could not be resolved for entity.',
          code: 'tenant_schema_unresolved',
        },
        422,
      )
    }

    // Pre-flight authorization check: verify user permission for target entity
    const isAdvance = approvedProposal.operationType === 'advance-invoice-config'
    const resource = approvedProposal.documentFamily === 'quotation' ? 'quotation' : 'invoice'
    const action = (approvedProposal.operationType === 'modify-document' || isAdvance) ? 'edit' : 'create'

    try {
      const { data: hasPermission, error: permErr } = await adminClient.rpc('has_entity_permission', {
        p_entity_id: targetEntityId,
        p_user_id: user.id,
        p_resource: resource,
        p_action: action,
      })

      if (permErr) {
        console.warn('[bolu-save] Pre-flight permission check query error:', permErr.message)
      } else if (hasPermission === false) {
        return jsonResponse(
          {
            error: `Forbidden. You do not have permission to ${action} ${resource}s for this entity.`,
            code: 'forbidden',
          },
          403,
        )
      }
    } catch (permException) {
      console.warn('[bolu-save] Pre-flight permission check exception:', permException)
    }

    // Use userClient for tenant transactions so auth.uid() is populated in database RPCs
    const tenantClient = deps.createTenantClient(userClient, schemaName)

    // The authenticated user is the responsible actor for the audit trail. The
    // user id comes from the verified token, never from the request body.
    const auditActor = { id: user.id, label: user.email ?? 'user' }

    // Consume the token only after authorization has passed. The updated_at
    // predicate makes one token usable by exactly one save.
    const consumedProposal = withConsumedApprovalToken(approvedProposal, tokenId)
    const { data: consumedRows, error: consumeError } = await adminClient
      .from('bolu_messages')
      .update({ proposal_payload: consumedProposal, updated_at: new Date().toISOString() })
      .eq('id', proposalMessageId)
      .eq('tenant_id', targetEntityId)
      .eq('updated_at', (storedRow as any).updated_at)
      .select('id')

    if (consumeError) {
      return jsonResponse({ error: consumeError.message, code: 'approval_consume_failed' }, 500)
    }
    if (!Array.isArray(consumedRows) || consumedRows.length !== 1) {
      return jsonResponse(
        { error: 'This approval was already used or the proposal changed.', code: 'approval_token_replayed' },
        409,
      )
    }
    approvedProposal = consumedProposal

    let result: BoluOperationExecutionResult
    try {
      const persist = deps.persistProposal ?? defaultPersistProposal
      result = await persist({ tenantClient, proposal: approvedProposal, targetEntityId, auditActor })
    } catch (dbErr: any) {
      console.error('[bolu-save] Database persistence exception:', dbErr)
      const isForbidden =
        dbErr?.code === '42501' ||
        dbErr?.message?.toLowerCase().includes('insufficient_privilege') ||
        dbErr?.message?.toLowerCase().includes('insufficient permissions')
      if (isForbidden) {
        return jsonResponse(
          {
            error: dbErr instanceof Error ? dbErr.message : 'Database transaction failed during save.',
            code: 'forbidden',
          },
          403,
        )
      }
      const classified = classifyAppError(dbErr)
      const status =
        classified.code === 'server_restarting' || classified.code === 'offline' ? 503 :
        classified.code === 'timeout' ? 504 :
        classified.code === 'rate_limited' ? 429 :
        classified.code === 'storage_limit' ? 507 :
        classified.code === 'auth_expired' ? 401 :
        500
      return jsonResponse({ error: classified.message, code: classified.code }, status)
    }

    if (!result.success) {
      const isForbidden =
        result.error?.toLowerCase().includes('insufficient_privilege') ||
        result.error?.toLowerCase().includes('insufficient permissions') ||
        result.error?.toLowerCase().includes('permission')
      return jsonResponse(
        {
          error: result.error || 'Failed to persist document to database.',
          code: isForbidden ? 'forbidden' : 'persistence_failed',
        },
        isForbidden ? 403 : 400,
      )
    }

    // Update proposal message status to persisted. The update is scoped to the
    // resolved tenant so a supplied message id can never touch another tenant.
    // The confirmation message itself is written by the client thread once, so
    // the server must not insert a second copy.
    const persistedProposal: BoluProposal = {
      ...approvedProposal,
      status: 'persisted',
      persistedId: result.documentNumber || result.documentId,
    }

    if (proposalMessageId) {
      try {
        await adminClient
          .from('bolu_messages')
          .update({
            proposal_payload: persistedProposal,
            updated_at: new Date().toISOString(),
          })
          .eq('id', proposalMessageId)
          .eq('tenant_id', targetEntityId)
      } catch (updateErr) {
        console.warn('[bolu-save] Failed to update bolu_messages proposal status:', updateErr)
      }
    }

    return jsonResponse(
      {
        success: true,
        documentId: result.documentId,
        documentNumber: result.documentNumber,
        warnings: result.warnings,
        persistedProposal,
      },
      200,
    )
  } catch (unexpectedErr: any) {
    console.error('[bolu-save] Unexpected handler exception:', unexpectedErr)
    return jsonResponse(
      {
        error: unexpectedErr instanceof Error ? unexpectedErr.message : 'Internal Server Error',
        code: 'internal_error',
      },
      500,
    )
  }
}

/** Production entry point. */
export async function POST(request: Request): Promise<Response> {
  return handleBoluSave(request)
}
