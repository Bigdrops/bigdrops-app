/**
 * bolu-approval-token.ts - server-signed Gate 1 approval tokens.
 *
 * A token binds one Gate 1 approval to a durable proposal record:
 *   proposalId (bolu_messages.id), proposalVersion, contentHash, gate,
 *   userId, jti, issued-at and expiry.
 *
 * HMAC-SHA256 is computed with Web Crypto. The secret is read from the
 * environment by the API routes only; it is never bundled into client code,
 * logged, or stored in the repository.
 */

export const BOLU_APPROVAL_TOKEN_PREFIX = 'bolu1'
export const BOLU_APPROVAL_GATE = 'gate1' as const

export interface BoluApprovalTokenPayload {
  v: 1
  jti: string
  proposalId: string
  proposalVersion: number
  contentHash: string
  gate: typeof BOLU_APPROVAL_GATE
  userId: string
  iat: number
  exp: number
}

export interface BoluApprovalTokenExpectation {
  proposalId: string
  proposalVersion: number
  contentHash: string
  userId: string
  gate: typeof BOLU_APPROVAL_GATE
}

export type BoluApprovalTokenVerification =
  | { ok: true; payload: BoluApprovalTokenPayload }
  | { ok: false; code: string; error: string }

const encoder = new TextEncoder()

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlDecode(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function hmacKey(secret: string, usage: KeyUsage[]): Promise<CryptoKey> {
  if (!secret) throw new Error('Approval secret is required.')
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    usage,
  )
}

/** Issues a signed token. Server-only: requires the approval secret. */
export async function signApprovalToken(
  payload: BoluApprovalTokenPayload,
  secret: string,
): Promise<string> {
  const body = base64UrlEncode(encoder.encode(JSON.stringify(payload)))
  const key = await hmacKey(secret, ['sign'])
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(body)))
  return `${BOLU_APPROVAL_TOKEN_PREFIX}.${body}.${base64UrlEncode(signature)}`
}

function isTokenPayload(value: unknown): value is BoluApprovalTokenPayload {
  if (!value || typeof value !== 'object') return false
  const payload = value as Record<string, unknown>
  return (
    payload.v === 1 &&
    typeof payload.jti === 'string' && payload.jti.length > 0 &&
    typeof payload.proposalId === 'string' && payload.proposalId.length > 0 &&
    typeof payload.proposalVersion === 'number' &&
    typeof payload.contentHash === 'string' && payload.contentHash.length > 0 &&
    payload.gate === BOLU_APPROVAL_GATE &&
    typeof payload.userId === 'string' && payload.userId.length > 0 &&
    typeof payload.iat === 'number' &&
    typeof payload.exp === 'number'
  )
}

/** Verifies signature, expiry and every bound claim. */
export async function verifyApprovalToken(
  token: unknown,
  secret: string,
  expected: BoluApprovalTokenExpectation,
): Promise<BoluApprovalTokenVerification> {
  if (typeof token !== 'string' || token.length === 0) {
    return { ok: false, code: 'approval_token_missing', error: 'A server-issued approval token is required.' }
  }
  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== BOLU_APPROVAL_TOKEN_PREFIX) {
    return { ok: false, code: 'approval_token_malformed', error: 'The approval token is malformed.' }
  }

  let payload: unknown
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1])))
  } catch {
    return { ok: false, code: 'approval_token_malformed', error: 'The approval token is malformed.' }
  }
  if (!isTokenPayload(payload)) {
    return { ok: false, code: 'approval_token_malformed', error: 'The approval token is malformed.' }
  }

  let signatureValid = false
  try {
    const key = await hmacKey(secret, ['verify'])
    signatureValid = await crypto.subtle.verify(
      'HMAC',
      key,
      base64UrlDecode(parts[2]) as BufferSource,
      encoder.encode(parts[1]) as BufferSource,
    )
  } catch {
    return { ok: false, code: 'approval_token_unverifiable', error: 'The approval token could not be verified.' }
  }
  if (!signatureValid) {
    return { ok: false, code: 'approval_token_signature_invalid', error: 'The approval token signature is invalid.' }
  }

  const now = Math.floor(Date.now() / 1000)
  if (payload.exp <= now) {
    return { ok: false, code: 'approval_token_expired', error: 'The approval token has expired.' }
  }
  if (payload.iat > now + 60) {
    return { ok: false, code: 'approval_token_invalid', error: 'The approval token issue time is invalid.' }
  }
  if (payload.gate !== expected.gate) {
    return { ok: false, code: 'approval_token_gate_mismatch', error: 'The approval token is for a different gate.' }
  }
  if (payload.userId !== expected.userId) {
    return { ok: false, code: 'approval_token_user_mismatch', error: 'The approval token was issued to another user.' }
  }
  if (payload.proposalId !== expected.proposalId) {
    return { ok: false, code: 'approval_token_proposal_mismatch', error: 'The approval token is for another proposal.' }
  }
  if (payload.proposalVersion !== expected.proposalVersion) {
    return { ok: false, code: 'approval_token_version_mismatch', error: 'The approval token is for another proposal version.' }
  }
  if (payload.contentHash !== expected.contentHash) {
    return { ok: false, code: 'approval_token_hash_mismatch', error: 'The approval token is for different proposal content.' }
  }

  return { ok: true, payload }
}
