/**
 * Severity for a diagnostic log entry.
 *
 * Smallest set the callers justify: the registry only receives failures
 * (`feedback.error` and the `feedback.promise` catch), so there is no 'info'
 * level. 'critical' marks server-side or crash-level failures, 'warning'
 * marks recoverable client-side ones, and 'error' is the default.
 */
export type ErrorSeverity = 'warning' | 'error' | 'critical'

export const ERROR_SEVERITIES = ['warning', 'error', 'critical'] as const

export const DEFAULT_ERROR_SEVERITY: ErrorSeverity = 'error'

export const SEVERITY_LABELS: Record<ErrorSeverity, string> = {
  warning: 'Warning',
  error: 'Error',
  critical: 'Critical',
}

// Only status-shaped numbers count, so stack line numbers or quantities do
// not turn an ordinary failure into a critical one.
const CRITICAL_PATTERN =
  /HTTP\s+5\d\d|\b5\d\d\s+(?:Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)|(?:status|code|returned|responded)\s*[:=]?\s*5\d\d|\b(?:uncaught|unhandled|fatal|crash(?:ed)?|out of memory|segmentation fault|stack overflow)\b/i

const WARNING_PATTERN =
  /HTTP\s+4\d\d|\b4\d\d\s+(?:Bad Request|Unauthorized|Forbidden|Not Found|Conflict|Unprocessable|Too Many Requests)|(?:status|code|returned|responded)\s*[:=]?\s*4\d\d|\b(?:unauthorized|forbidden|not found|timeout|timed out|too many requests|rate limit|validation|invalid|required)\b/i

export function deriveSeverity(title: string, diagnostic = ''): ErrorSeverity {
  const text = `${title}\n${diagnostic}`
  if (CRITICAL_PATTERN.test(text)) return 'critical'
  if (WARNING_PATTERN.test(text)) return 'warning'
  return DEFAULT_ERROR_SEVERITY
}

export function isErrorSeverity(value: unknown): value is ErrorSeverity {
  return typeof value === 'string' && (ERROR_SEVERITIES as readonly string[]).includes(value)
}

/** Stored severity wins; missing or corrupt values fall back to derivation. */
export function getEntrySeverity(entry: {
  severity?: unknown
  title: string
  diagnostic?: string
}): ErrorSeverity {
  return isErrorSeverity(entry.severity)
    ? entry.severity
    : deriveSeverity(entry.title, entry.diagnostic)
}
