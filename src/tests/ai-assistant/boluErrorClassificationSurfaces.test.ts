/**
 * Retry and error-classification regression tests.
 *
 * Covers the Settings cold-start wake-up path (strictly 6 HTTP attempts, never
 * stacked retries), the missing-table vs transient-storage classifier in
 * api/bolu-provider-config.ts, and persistence error mapping in api/bolu-save.ts.
 */

import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'

import {
  isStorageMissingError,
  isTransientStorageError,
} from '../../../api/bolu-provider-config'
import { handleBoluSave, type BoluSaveDependencies } from '../../../api/bolu-save'
import {
  approveBoluProposal,
  buildInvoiceCreateProposal,
  type BoluProposal,
} from '@/lib/ai-assistant/bolu-operations'
import { recordGate2Confirmation } from '@/lib/ai-assistant/bolu-proposal-integrity'
import { signApprovalToken } from '@/lib/ai-assistant/bolu-approval-token'
import { loadWithWakeUp } from '@/pages/settings/bolu-provider/loadWithWakeUp'

describe('Settings cold-start wake-up does not stack retries', () => {
  it('issues strictly 6 HTTP requests, never 6 x 4, when the backend keeps returning 503', async () => {
    mock.module('@/lib/ai-assistant/bolu-session-refresh', () => ({
      getBoluAccessToken: async () => 'test-token',
      refreshBoluSessionOnce: async () => null,
    }))
    mock.module('@capacitor/core', () => ({
      Capacitor: {
        isNativePlatform: () => false,
        getPlatform: () => 'web',
        isPluginAvailable: () => false,
      },
    }))

    const { boluProviderApi } = await import('@/pages/settings/bolu-provider/api')

    let fetchCalls = 0
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => {
      fetchCalls += 1
      return new Response(
        JSON.stringify({ error: 'Server is waking up.', code: 'server_restarting' }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      )
    }) as typeof fetch

    try {
      await expect(
        loadWithWakeUp(
          (signal) => boluProviderApi.getStatus(signal, { maxRetries: 0 }),
          { delaysMs: [0, 0, 0, 0, 0], timeoutMs: 1000, online: true },
        ),
      ).rejects.toMatchObject({ code: 'server_restarting' })
      expect(fetchCalls).toBe(6)
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

describe('isStorageMissingError', () => {
  it('returns false for transient PostgREST schema-cache failures', () => {
    expect(isStorageMissingError({ code: 'PGRST002', message: 'Could not query the database for the schema cache' })).toBe(false)
    expect(isStorageMissingError(new Error('Could not query the database for the schema cache'))).toBe(false)
  })

  it('returns true only for genuine missing-table signals', () => {
    expect(isStorageMissingError({ code: '42P01', message: 'relation "public.app_ai_provider_connections" does not exist' })).toBe(true)
    expect(isStorageMissingError({ code: 'PGRST205', message: "Could not find the table 'public.app_ai_provider_connections' in the schema cache" })).toBe(true)
    expect(isStorageMissingError(new Error('Could not find the table public.app_ai_provider_connections'))).toBe(true)
    expect(isStorageMissingError(new Error('relation "public.app_ai_provider_connections" does not exist'))).toBe(true)
  })

  it('routes transient storage failures through classification', () => {
    for (const err of [
      { code: 'PGRST000' },
      { code: 'PGRST001' },
      { code: 'PGRST002', message: 'Could not query the database for the schema cache' },
      { code: 'PGRST003' },
      { code: '57P03' },
      { code: '53300' },
      { code: 'ETIMEDOUT' },
      { code: 'ECONNRESET' },
      new Error('Could not query the database for the schema cache'),
    ]) {
      expect(isTransientStorageError(err), JSON.stringify(err)).toBe(true)
    }
    expect(isTransientStorageError({ code: '42P01' })).toBe(false)
    expect(isTransientStorageError({ code: 'PGRST205' })).toBe(false)
  })
})

describe('bolu-save persistence exception classification', () => {
  const SECRET = `test-${crypto.randomUUID()}-${crypto.randomUUID()}`
  const TENANT = 'entity-1'
  const USER = 'user-1'

  beforeEach(() => {
    process.env.BOLU_APPROVAL_SECRET = SECRET
  })
  afterEach(() => {
    delete process.env.BOLU_APPROVAL_SECRET
  })

  async function runSaveThrowing(dbErr: unknown): Promise<Response> {
    const base = buildInvoiceCreateProposal({
      client_name: 'Tunde',
      items: [{ description: 'Salt', quantity: 1, unit_price: 15000 }],
    })
    const approved = approveBoluProposal(base)
    const confirmed = recordGate2Confirmation(approved)
    if (!confirmed) throw new Error('Gate 2 confirmation failed')
    const jti = crypto.randomUUID()
    const proposal: BoluProposal = { ...confirmed, approvalTokenId: jti }
    const token = await signApprovalToken(
      {
        v: 1,
        jti,
        proposalId: 'msg-1',
        proposalVersion: proposal.proposalVersion!,
        contentHash: proposal.contentHash!,
        gate: 'gate1',
        userId: USER,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 900,
      },
      SECRET,
    )

    let stored = {
      id: 'msg-1',
      tenant_id: TENANT,
      proposal_payload: proposal,
      updated_at: '2026-01-01T00:00:00.000Z',
    }
    const query: any = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: stored, error: null }),
      update: (payload: Record<string, unknown>) => {
        stored = {
          ...stored,
          ...payload,
          updated_at: String(payload.updated_at ?? stored.updated_at),
        }
        return query
      },
      then: (resolve: (value: unknown) => void) => resolve({ data: [{ id: 'msg-1' }], error: null }),
    }
    const adminClient: any = {
      from: () => query,
      rpc: async (name: string) => {
        if (name === '_prov_get_schema_name') return { data: 'entity_test_tenant', error: null }
        if (name === 'has_entity_permission') return { data: true, error: null }
        throw new Error(`Unexpected rpc ${name}`)
      },
    }
    const deps: BoluSaveDependencies = {
      resolveUser: async () => ({ user: { id: USER, email: 'user@example.com' }, token: 'token' }),
      getAdminClient: () => adminClient,
      getUserClient: () => ({}) as any,
      createTenantClient: (() => ({ isReady: true, schemaName: 'entity_test_tenant' })) as any,
      persistProposal: async () => {
        throw dbErr
      },
    }

    return handleBoluSave(
      new Request('http://localhost/api/bolu-save', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          proposal,
          tenantId: TENANT,
          entityId: TENANT,
          proposalMessageId: 'msg-1',
          approvalToken: token,
        }),
      }),
      deps,
    )
  }

  it('maps transient database failures to accurate status codes', async () => {
    const cases: Array<[unknown, number]> = [
      [{ code: '57P03', message: 'the database system is starting up' }, 503],
      [{ code: 'PGRST002', message: 'Could not query the database for the schema cache' }, 503],
      [{ code: 'PGRST003', message: 'Timed out acquiring connection from pool' }, 504],
      [{ code: '53300', message: 'sorry, too many clients already' }, 429],
    ]
    for (const [dbErr, status] of cases) {
      const res = await runSaveThrowing(dbErr)
      const body = (await res.json()) as { error: string; code: string }
      expect(res.status, JSON.stringify(dbErr)).toBe(status)
      expect(body.error).not.toContain('schema cache')
      expect(body.error).not.toContain('pool')
    }
  })

  it('maps a real constraint failure to a safe 500 without leaking raw SQL', async () => {
    const res = await runSaveThrowing({
      code: '23505',
      message: 'duplicate key value violates unique constraint "invoices_number_key" (SQL: INSERT INTO entity_x.invoices ...)',
    })
    const body = (await res.json()) as { error: string; code: string }
    expect(res.status).toBe(500)
    expect(body.code).toBe('sql_error')
    expect(body.error).not.toContain('INSERT')
    expect(body.error).not.toContain('invoices')
    expect(body.error).not.toContain('constraint')
  })

  it('keeps 42501 permission failures as 403 forbidden', async () => {
    const res = await runSaveThrowing({ code: '42501', message: 'permission denied for table invoices' })
    const body = (await res.json()) as { error: string; code: string }
    expect(res.status).toBe(403)
    expect(body.code).toBe('forbidden')
  })
})
