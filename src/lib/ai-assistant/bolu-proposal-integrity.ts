/**
 * bolu-proposal-integrity.ts - approval binding for Bolu document proposals.
 *
 * A proposal carries an immutable version and a deterministic content hash.
 * Gate 1 approval and Gate 2 confirmation are records bound to that exact
 * version/hash; a correction changes the content, which bumps the version,
 * clears both records and forces a fresh review.
 *
 * The hash is a deterministic 128-bit integrity fingerprint (four FNV-1a
 * lanes over canonical JSON), not a cryptographic signature. It detects stale
 * or different content; it does not authenticate who wrote the record.
 */

import type { BoluGateRecord, BoluProposal } from './bolu-operations'

/** Fields that describe workflow/approval state rather than proposal content. */
const NON_CONTENT_KEYS = new Set([
  'proposalVersion',
  'contentHash',
  'gate1Approval',
  'gate2Confirmation',
  'status',
  'persistedId',
  'errorMessage',
  'approvalTokenId',
  'consumedApprovalTokenIds',
])

function canonicalize(value: unknown, isRoot = false): unknown {
  if (Array.isArray(value)) return value.map((entry) => canonicalize(entry, false))
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>
    const target: Record<string, unknown> = {}
    for (const key of Object.keys(source).sort()) {
      if (isRoot && NON_CONTENT_KEYS.has(key)) continue
      const entry = source[key]
      if (entry === undefined) continue
      target[key] = canonicalize(entry, false)
    }
    return target
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return null
  return value
}

function fnv128(text: string): string {
  const lanes = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b].map((seed) => seed >>> 0)
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    for (let lane = 0; lane < lanes.length; lane++) {
      lanes[lane] ^= code
      lanes[lane] = Math.imul(lanes[lane], 0x01000193) >>> 0
    }
  }
  return lanes.map((lane) => lane.toString(16).padStart(8, '0')).join('')
}

/** Deterministic hash of everything that affects the proposed document. */
export function proposalContentHash(proposal: Partial<BoluProposal> | null | undefined): string {
  return fnv128(JSON.stringify(canonicalize(proposal ?? null, true)))
}

/** True when both proposals describe the same document content. */
export function proposalContentMatches(
  left: Partial<BoluProposal> | null | undefined,
  right: Partial<BoluProposal> | null | undefined,
): boolean {
  return proposalContentHash(left) === proposalContentHash(right)
}

/**
 * Ensures the proposal carries a current version/hash. Content that differs
 * from the stored hash is a new version and loses any prior approvals.
 */
export function ensureProposalIntegrity<T extends BoluProposal>(proposal: T): T {
  const hash = proposalContentHash(proposal)
  if (proposal.contentHash === hash && typeof proposal.proposalVersion === 'number') {
    return proposal
  }
  return {
    ...proposal,
    proposalVersion: (proposal.proposalVersion ?? 0) + 1,
    contentHash: hash,
    gate1Approval: null,
    gate2Confirmation: null,
    approvalTokenId: null,
  }
}

/** Records Gate 1 approval against the proposal's current version/hash. */
export function recordGate1Approval<T extends BoluProposal>(proposal: T): T {
  if (proposal.status !== 'approved_pending_save') return proposal
  const hash = proposalContentHash(proposal)
  if (typeof proposal.proposalVersion !== 'number' || proposal.contentHash !== hash) return proposal
  const record: BoluGateRecord = {
    proposalVersion: proposal.proposalVersion,
    contentHash: hash,
    recordedAt: new Date().toISOString(),
  }
  return { ...proposal, gate1Approval: record, gate2Confirmation: null }
}

/** True when Gate 1 was recorded for the proposal's current content. */
export function hasValidGate1Approval<T extends Partial<BoluProposal>>(
  proposal: T | null | undefined,
): proposal is T & { gate1Approval: BoluGateRecord } {
  if (!proposal?.gate1Approval || typeof proposal.proposalVersion !== 'number') return false
  const hash = proposalContentHash(proposal)
  return (
    proposal.contentHash === hash &&
    proposal.gate1Approval.proposalVersion === proposal.proposalVersion &&
    proposal.gate1Approval.contentHash === hash
  )
}

/**
 * Records Gate 2 confirmation against the approved version/hash. Returns null
 * when Gate 1 is missing or does not match the current proposal.
 */
export function recordGate2Confirmation<T extends BoluProposal>(proposal: T): T | null {
  if (proposal.status !== 'approved_pending_save' && proposal.status !== 'saving') return null
  if (!hasValidGate1Approval(proposal)) return null
  const record: BoluGateRecord = {
    proposalVersion: proposal.proposalVersion!,
    contentHash: proposal.contentHash!,
    recordedAt: new Date().toISOString(),
  }
  return { ...proposal, gate2Confirmation: record }
}

/** True when Gate 2 was recorded for the same version/hash as Gate 1. */
export function hasValidGate2Confirmation<T extends Partial<BoluProposal>>(
  proposal: T | null | undefined,
): proposal is T & { gate2Confirmation: BoluGateRecord } {
  if (!proposal?.gate2Confirmation || !hasValidGate1Approval(proposal)) return false
  return (
    proposal.gate2Confirmation.proposalVersion === proposal.gate1Approval.proposalVersion &&
    proposal.gate2Confirmation.contentHash === proposal.gate1Approval.contentHash
  )
}

/** Clears approvals without changing proposal content (cancel/reject/reopen). */
export function clearProposalApprovals<T extends BoluProposal>(proposal: T): T {
  return { ...proposal, gate1Approval: null, gate2Confirmation: null, approvalTokenId: null }
}

/** Adds a consumed token id, keeping bounded replay history. */
export function withConsumedApprovalToken<T extends BoluProposal>(proposal: T, jti: string): T {
  const consumed = proposal.consumedApprovalTokenIds ?? []
  if (consumed.includes(jti)) return proposal
  return { ...proposal, consumedApprovalTokenIds: [...consumed, jti].slice(-20) }
}

export type GateVerification =
  | { ok: true; proposal: BoluProposal }
  | { ok: false; code: string; error: string }

function reject(code: string, error: string): GateVerification {
  return { ok: false, code, error }
}

/**
 * Server-side verification for a Gate 2 save.
 *
 * The submitted proposal must be the exact version/hash that carries durable
 * Gate 1 and Gate 2 records. The stored proposal - not the request body - is
 * returned as the authoritative content to persist.
 */
export function verifyGateApprovals(
  stored: BoluProposal | null | undefined,
  submitted: BoluProposal | null | undefined,
): GateVerification {
  if (!stored) return reject('approval_record_missing', 'No durable proposal record was found for this save.')
  if (typeof stored.proposalVersion !== 'number' || !stored.contentHash) {
    return reject('proposal_integrity_missing', 'The stored proposal has no version or content hash. Review it again.')
  }
  if (proposalContentHash(stored) !== stored.contentHash) {
    return reject('proposal_integrity_invalid', 'The stored proposal content does not match its recorded hash.')
  }
  if (!hasValidGate1Approval(stored)) {
    return reject('gate1_not_verified', 'Gate 1 approval was not recorded for this proposal version.')
  }
  if (!hasValidGate2Confirmation(stored)) {
    return reject('gate2_not_verified', 'Gate 2 confirmation was not recorded for this proposal version.')
  }
  if (stored.status !== 'approved_pending_save' && stored.status !== 'saving') {
    return reject('gate_not_approved', `The stored proposal is not awaiting save (status: ${stored.status}).`)
  }
  if (!submitted) return reject('proposal_missing', 'No proposal was submitted with the save request.')
  if (submitted.opId !== stored.opId) {
    return reject('proposal_mismatch', 'The submitted proposal does not match the approved operation.')
  }
  if (
    submitted.proposalVersion !== stored.proposalVersion ||
    submitted.contentHash !== stored.contentHash ||
    proposalContentHash(submitted) !== stored.contentHash
  ) {
    return reject('proposal_version_mismatch', 'This save is for a different proposal version. Review the current proposal.')
  }
  return { ok: true, proposal: stored }
}
