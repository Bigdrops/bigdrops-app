import { Badge } from '@/components/ui/badge'
import { SEVERITY_LABELS, type ErrorSeverity } from '@/lib/errorSeverity'
import { cn } from '@/lib/utils'

const SEVERITY_CLASSES: Record<ErrorSeverity, string> = {
  warning: 'border-bd-status-warning-border bg-bd-status-warning-bg text-bd-status-warning-text',
  error: 'border-bd-status-danger-border bg-bd-status-danger-bg text-bd-status-danger-text',
  critical:
    'border-bd-status-danger-text bg-bd-status-danger-bg font-extrabold text-bd-status-danger-text ring-1 ring-inset ring-bd-status-danger-text',
}

/**
 * Severity badge: the text label carries the meaning, the colour only
 * reinforces it, so it stays readable without colour perception.
 */
export function SeverityBadge({
  severity,
  className,
}: {
  severity: ErrorSeverity
  className?: string
}) {
  return (
    <Badge
      variant="secondary"
      data-severity={severity}
      className={cn(SEVERITY_CLASSES[severity], className)}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {SEVERITY_LABELS[severity]}
    </Badge>
  )
}
