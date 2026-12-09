import type { TenantClient } from '@/lib/tenantClient'
import { Rfq } from './types'

export async function loadRfqsFromSupabase(tenantClient: TenantClient) {
  const { data, error } = await tenantClient
    .from('rfqs')
    .select('*')
    .is('archived_at', null)
    .order('created_at', { ascending: false })

  if (error) {
    throw error
  }

  return data as any[]
}

/** The item rows of one RFQ. RFQ items carry no prices. */
export async function loadRfqItems(rfqId: string, tenantClient: TenantClient) {
  if (!rfqId) return []

  const { data, error } = await tenantClient
    .from('rfq_items')
    .select('id, rfq_id, sort_order, description, quantity, unit, specification, notes')
    .eq('rfq_id', rfqId)
    .order('sort_order')

  if (error) {
    throw error
  }

  return data ?? []
}

export async function archiveRfq(id: string, tenantClient: TenantClient) {
  const { error } = await tenantClient
    .from('rfqs')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', id)

  if (error) {
    throw error
  }
}

export async function deleteRfq(id: string, tenantClient: TenantClient) {
  const { error: itemsError } = await tenantClient
    .from('rfq_items')
    .delete()
    .eq('rfq_id', id)

  if (itemsError) {
    throw itemsError
  }

  const { error } = await tenantClient
    .from('rfqs')
    .delete()
    .eq('id', id)

  if (error) {
    throw error
  }
}
