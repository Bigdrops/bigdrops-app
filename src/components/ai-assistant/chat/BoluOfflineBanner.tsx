import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, CloudOff, RotateCw, X } from 'lucide-react'
import { useBoluSendQueue } from '@/lib/ai-assistant/hooks/useBoluSendQueue'

function countLabel(count: number): string {
  return `${count} message${count === 1 ? '' : 's'}`
}

/**
 * BoluOfflineBanner
 *
 * Connection indicator for online / offline / reconnecting, plus a degraded
 * mode that is honest about what still works: drafts and messages are saved
 * on this device and only leave the queue once a send is accepted. Status is
 * announced from an always-mounted polite live region (text and icon, never
 * color alone), retry and dismiss are 44px targets, and motion is disabled
 * under reduced-motion.
 */
export function BoluOfflineBanner() {
  const { status, items, queuedCount, failedCount, retry, dismiss } = useBoluSendQueue()

  // "Back online" is shown briefly after a reconnect so the online state is
  // visible too, not just the absence of a warning.
  const [reconnected, setReconnected] = useState(false)
  const previousStatus = useRef(status)
  useEffect(() => {
    const previous = previousStatus.current
    previousStatus.current = status
    if (status !== 'online' || previous === 'online') {
      setReconnected(false)
      return
    }
    setReconnected(true)
    const timer = window.setTimeout(() => setReconnected(false), 4000)
    return () => window.clearTimeout(timer)
  }, [status])

  const visible = status !== 'online' || items.length > 0 || reconnected

  // Count-free while reconnecting: the queue drains item by item, so a count
  // would re-announce on every send. The visible text carries the live count.
  const announcement =
    status === 'offline'
      ? queuedCount > 0
        ? `Offline. ${countLabel(queuedCount)} saved on this device will be sent when you reconnect.`
        : 'Offline. Messages you send are saved on this device and sent when you reconnect.'
      : status === 'reconnecting'
        ? 'Reconnecting. Saved messages are waiting to send.'
        : failedCount > 0
          ? `${countLabel(failedCount)} could not be sent. Retry or dismiss ${failedCount === 1 ? 'it' : 'them'}.`
          : reconnected
            ? 'Back online.'
            : ''

  const heading =
    status === 'offline'
      ? "You're offline"
      : status === 'reconnecting'
        ? 'Reconnecting'
        : failedCount > 0
          ? 'Some messages could not be sent'
          : 'Back online'

  const detail =
    status === 'offline'
      ? `Bolu cannot reply until the connection returns. Keep writing: messages and drafts are saved on this device.${
          queuedCount > 0 ? ` ${countLabel(queuedCount)} waiting.` : ''
        }`
      : status === 'reconnecting'
        ? `${countLabel(queuedCount)} waiting to send. They go out automatically, one at a time.`
        : failedCount > 0
          ? 'Retry or dismiss them below.'
          : 'The connection is back.'

  return (
    <>
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </p>
      {visible ? (
        <section
          aria-label="Message delivery status"
          className="bg-[var(--ac-muted-surface)] px-3 py-2 sm:px-4"
        >
          <div className="flex flex-col gap-2">
            <div className="flex items-start gap-2">
              {status === 'offline' ? (
                <CloudOff className="mt-0.5 size-4 shrink-0 text-[var(--ac-muted)]" aria-hidden="true" />
              ) : status === 'reconnecting' ? (
                <RotateCw
                  className="mt-0.5 size-4 shrink-0 text-[var(--ac-muted)] motion-safe:animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : failedCount > 0 ? (
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--ac-attn)]" aria-hidden="true" />
              ) : (
                <Check className="mt-0.5 size-4 shrink-0 text-[var(--ac-accent)]" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium leading-snug text-[var(--ac-ink)]">{heading}</p>
                <p className="mt-0.5 text-xs leading-snug text-[var(--ac-muted)]">{detail}</p>
              </div>
            </div>

            {items.length > 0 ? (
              <ul
                aria-label="Saved messages"
                className="flex max-h-40 flex-col gap-1.5 overflow-y-auto overscroll-contain pr-1"
              >
                {items.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-col gap-1.5 rounded-lg border border-[var(--ac-line)] bg-[var(--ac-surface)] p-2 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 break-words text-xs text-[var(--ac-ink)]">{item.text}</p>
                      {item.status === 'failed' && item.error ? (
                        <p className="mt-0.5 text-[11px] text-[var(--ac-muted)]">{item.error}</p>
                      ) : null}
                    </div>

                    {item.status === 'failed' ? (
                      <div className="flex shrink-0 items-center gap-1 self-end sm:self-auto">
                        <button
                          type="button"
                          onClick={() => retry(item.id)}
                          aria-label={`Retry sending: ${item.text}`}
                          className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[var(--ac-accent)] hover:bg-[var(--ac-accent-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ac-accent)] motion-safe:transition-colors motion-reduce:transition-none"
                        >
                          <RotateCw className="size-4" aria-hidden="true" />
                          Retry
                        </button>
                        <button
                          type="button"
                          onClick={() => dismiss(item.id)}
                          aria-label={`Dismiss failed message: ${item.text}`}
                          className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[var(--ac-muted)] hover:bg-[var(--ac-muted-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ac-accent)] motion-safe:transition-colors motion-reduce:transition-none"
                        >
                          <X className="size-4" aria-hidden="true" />
                          Dismiss
                        </button>
                      </div>
                    ) : (
                      <span className="self-end text-[11px] text-[var(--ac-muted)] sm:self-auto">
                        {item.status === 'sending'
                          ? 'Sending…'
                          : status === 'offline'
                            ? 'Saved on this device'
                            : 'Waiting to send'}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  )
}
