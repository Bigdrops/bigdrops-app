/**
 * Pure, user-facing error classification shared by the browser and server.
 * It never includes raw SQL, stack traces, table names or credentials.
 */

export type AppErrorCode =
  | 'offline'
  | 'timeout'
  | 'server_restarting'
  | 'rate_limited'
  | 'auth_expired'
  | 'storage_limit'
  | 'cancelled'
  | 'sql_error'
  | 'unknown'

export type ClassifiedAppError = {
  code: AppErrorCode
  title: string
  message: string
  retryable: boolean
}

export type ClassifyInput = {
  status?: number | null
  code?: string | number | null
  name?: string | null
  message?: string | null
  aborted?: boolean
  /** Pass `navigator.onLine` on the client; omitted on the server. */
  online?: boolean
}

const TITLES: Record<AppErrorCode, string> = {
  offline: 'No internet connection',
  timeout: 'Request timed out',
  server_restarting: 'Server is waking up',
  rate_limited: 'Too many requests',
  auth_expired: 'Session expired',
  storage_limit: 'Storage temporarily full',
  cancelled: 'Cancelled',
  sql_error: 'Record problem',
  unknown: 'Could not complete the request',
}

const MESSAGES: Record<AppErrorCode, string> = {
  offline: 'No internet connection. Check your network and try again.',
  timeout: 'The request timed out. Please try again.',
  server_restarting: 'Server is waking up or restarting. Please try again in a moment.',
  rate_limited: 'Too many requests right now. Please wait a moment and try again.',
  auth_expired: 'Your session expired. Please sign in again.',
  storage_limit: 'Server storage is temporarily full. Contact support if this persists.',
  cancelled: 'Cancelled.',
  sql_error: 'A record could not be read or saved. Check the details and try again.',
  unknown: 'Something went wrong while reaching the server. Please try again.',
}

function result(code: AppErrorCode): ClassifiedAppError {
  return {
    code,
    title: TITLES[code],
    message: MESSAGES[code],
    retryable: code === 'offline' || code === 'timeout' || code === 'server_restarting' || code === 'rate_limited',
  }
}

function text(input: ClassifyInput): string {
  return `${input.name ?? ''} ${input.message ?? ''} ${input.code ?? ''}`.toLowerCase()
}

/** True only for genuine database constraint/schema failures. */
function isSqlError(input: ClassifyInput): boolean {
  const code = String(input.code ?? '').toUpperCase()
  if (/^(23505|23502|23503|23514|22P02|42P01|42703|42883|22001)$/.test(code)) return true
  return /\b(constraint|relation .+ does not exist|column .+ does not exist|syntax error at or near|duplicate key value)\b/.test(text(input))
}

export function classifyAppError(value: unknown, context: { online?: boolean } = {}): ClassifiedAppError {
  const input: ClassifyInput =
    value && typeof value === 'object'
      ? (value as ClassifyInput)
      : { message: value == null ? '' : String(value) }
  const online = input.online ?? context.online
  const message = text(input)
  const status = input.status ?? null
  const code = String(input.code ?? '').toUpperCase()

  if (input.aborted === true || input.name === 'AbortError') {
    // A timeout abort carries timing evidence; an explicit abort/unmount is silent.
    return result(/timeout|timed out|etimedout|504/.test(message) ? 'timeout' : 'cancelled')
  }
  if (online === false) return result('offline')
  if (status === 0 && /failed to fetch|network|load failed|econn|enotfound|offline/.test(message)) {
    return result('offline')
  }
  if (/failed to fetch|networkerror|enotfound|econnrefused|load failed/.test(message)) return result('offline')
  if (status === 504 || code.startsWith('PGRST003') || code === 'ETIMEDOUT' || /timed? ?out|timeout/.test(message)) {
    return result('timeout')
  }
  if (
    status === 502 || status === 503 ||
    /^(PGRST000|PGRST001|PGRST002|57P03|ECONNRESET)$/.test(code) ||
    /warming|starting up|bad gateway|service unavailable/.test(message)
  ) {
    return result('server_restarting')
  }
  if (status === 429 || code === '53300' || /rate.?limit|too many requests/.test(message)) {
    return result('rate_limited')
  }
  if (status === 401 || /^(PGRST302|PGRST303)$/.test(code)) return result('auth_expired')
  if (status === 403) return result('auth_expired')
  if (status === 400) return result('unknown')
  if (/^(25006|53100)$/.test(code)) return result('storage_limit')
  if (isSqlError(input)) return result('sql_error')
  return result('unknown')
}
