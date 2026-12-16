import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export interface DecisionCardOption {
  id: string
  label: string
  recommended?: boolean
  description?: string
}

export interface DecisionCardItem {
  id: string
  kind: 'clarification' | 'suggestion'
  prompt: string
  field?: string
  options: DecisionCardOption[]
  allowFreeText: boolean
}

export interface DecisionCardProps {
  items: DecisionCardItem[]
  disabled?: boolean
  onAnswerClarification: (
    questionId: string,
    answer: { optionId?: string; text?: string },
  ) => void | Promise<unknown>
  onApplySuggestion: (
    item: DecisionCardItem,
    value: { option?: DecisionCardOption; text?: string },
  ) => void | Promise<unknown>
  onLater: () => void
}

const TOTAL_FIELDS =
  /(total|subtotal|amount|price|unit_price|vat|wht|discount|charge|workmanship|transportation|shipping|install)/i

function describeDraftChange(item: DecisionCardItem): string {
  const field = item.field?.replace(/[_-]+/g, ' ').trim()
  if (!field) return 'This changes the draft'
  if (item.field && TOTAL_FIELDS.test(item.field)) {
    return `This changes ${field} and the total`
  }
  return `This changes ${field}`
}

/**
 * DecisionCard: focused, one-at-a-time decision surface rendered above the
 * composer for pending clarifications and model suggestions.
 */
export function DecisionCard({
  items,
  disabled = false,
  onAnswerClarification,
  onApplySuggestion,
  onLater,
}: DecisionCardProps) {
  const [index, setIndex] = useState(0)
  const [showFreeText, setShowFreeText] = useState(false)
  const [freeText, setFreeText] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const safeIndex = items.length > 0 ? Math.min(index, items.length - 1) : 0
  const current = items[safeIndex]

  useEffect(() => {
    setShowFreeText(false)
    setFreeText('')
  }, [current?.id])

  if (!current) return null

  const total = items.length
  const hasMultiple = total > 1
  const changeSummary = describeDraftChange(current)

  const submitOption = async (option: DecisionCardOption) => {
    if (disabled || submitting) return
    setSubmitting(true)
    try {
      if (current.kind === 'clarification') {
        await onAnswerClarification(current.id, { optionId: option.id })
      } else {
        await onApplySuggestion(current, { option })
      }
    } finally {
      setSubmitting(false)
    }
  }

  const submitText = async (raw: string) => {
    const clean = raw.trim()
    if (!clean || disabled || submitting) return
    setSubmitting(true)
    try {
      if (current.kind === 'clarification') {
        await onAnswerClarification(current.id, { text: clean })
      } else {
        await onApplySuggestion(current, { text: clean })
      }
      setFreeText('')
      setShowFreeText(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="ac-decision-wrap mx-3 mt-2 sm:mx-4">
      {hasMultiple ? (
        <p
          className="ac-decision-status mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--ac-muted)]"
          role="status"
        >
          <span
            className="inline-block size-1.5 shrink-0 rounded-full bg-[var(--ac-accent)]"
            aria-hidden="true"
          />
          <span>{total} items need your input</span>
        </p>
      ) : null}

      <section
        className="ac-decision-card rounded-2xl border border-[var(--ac-line)] bg-[var(--ac-muted-surface)] p-3"
        aria-label="Pending decision"
      >
        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ac-muted)]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center rounded-md bg-[var(--ac-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ac-accent)]">
              Needs you
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {hasMultiple ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Previous decision"
                  disabled={safeIndex === 0}
                  onClick={() => setIndex((i) => Math.max(0, i - 1))}
                  className="rounded-md p-1 text-[var(--ac-muted)] hover:bg-[var(--ac-surface)] hover:text-[var(--ac-ink)] disabled:opacity-40"
                >
                  <ChevronLeft className="size-3.5" aria-hidden="true" />
                </button>
                <span className="tabular-nums text-[11px] font-medium text-[var(--ac-ink)]">
                  {safeIndex + 1} of {total}
                </span>
                <button
                  type="button"
                  aria-label="Next decision"
                  disabled={safeIndex >= total - 1}
                  onClick={() => setIndex((i) => Math.min(total - 1, i + 1))}
                  className="rounded-md p-1 text-[var(--ac-muted)] hover:bg-[var(--ac-surface)] hover:text-[var(--ac-ink)] disabled:opacity-40"
                >
                  <ChevronRight className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : null}
            <button
              type="button"
              onClick={onLater}
              className="rounded-md px-2 py-0.5 text-[11px] font-medium text-[var(--ac-muted)] hover:bg-[var(--ac-surface)] hover:text-[var(--ac-ink)]"
            >
              Later
            </button>
          </div>
        </div>

        <p className="mt-2 text-xs font-semibold text-[var(--ac-ink)] leading-snug">
          {current.prompt}
        </p>

        <div role="group" aria-label={current.prompt} className="mt-2 space-y-1.5">
          {current.options.map((option, optIdx) => (
            <button
              key={option.id}
              type="button"
              disabled={disabled || submitting}
              onClick={() => void submitOption(option)}
              title={option.description ?? changeSummary}
              className="flex w-full items-start justify-between gap-2 rounded-xl border border-[var(--ac-line)] bg-[var(--ac-surface)] px-2.5 py-2 text-left text-xs text-[var(--ac-ink)] transition hover:border-[var(--ac-accent)] disabled:opacity-50"
            >
              <span className="flex min-w-0 items-start gap-2">
                <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-md border border-[var(--ac-line)] bg-[var(--ac-muted-surface)] text-[11px] font-semibold text-[var(--ac-muted)]">
                  {optIdx + 1}
                </span>
                <span className="min-w-0">
                  <span className="block font-medium">{option.label}</span>
                  {option.description ? (
                    <span className="mt-0.5 block text-[11px] leading-snug text-[var(--ac-muted)]">
                      {option.description}
                    </span>
                  ) : null}
                  <span className="mt-0.5 block text-[10px] leading-snug text-[var(--ac-muted)]">
                    {changeSummary}
                  </span>
                </span>
              </span>
              {option.recommended === true ? (
                <span className="shrink-0 rounded-md border border-[var(--ac-line)] bg-[var(--ac-muted-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ac-ink)]">
                  Recommended
                </span>
              ) : null}
            </button>
          ))}

          {current.allowFreeText ? (
            !showFreeText ? (
              <button
                type="button"
                disabled={disabled || submitting}
                onClick={() => setShowFreeText(true)}
                className="flex w-full items-start gap-2 rounded-xl border border-dashed border-[var(--ac-line)] bg-[var(--ac-surface)] px-2.5 py-2 text-left text-xs text-[var(--ac-muted)] transition hover:border-[var(--ac-accent)] hover:text-[var(--ac-ink)] disabled:opacity-50"
              >
                <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-md border border-[var(--ac-line)] bg-[var(--ac-muted-surface)] text-[11px] font-semibold text-[var(--ac-muted)]">
                  {current.options.length + 1}
                </span>
                <span className="min-w-0">
                  <span className="block">Something else...</span>
                  <span className="mt-0.5 block text-[10px] leading-snug text-[var(--ac-muted)]">
                    {changeSummary}
                  </span>
                </span>
              </button>
            ) : (
              <form
                className="flex items-center gap-1.5 pt-0.5"
                onSubmit={(event) => {
                  event.preventDefault()
                  void submitText(freeText)
                }}
              >
                <input
                  value={freeText}
                  disabled={disabled || submitting}
                  onChange={(event) => setFreeText(event.target.value)}
                  aria-label={`Your answer: ${current.prompt}`}
                  placeholder="Type your answer..."
                  autoFocus
                  className="min-w-0 flex-1 rounded-xl border border-[var(--ac-line)] bg-[var(--ac-surface)] px-2.5 py-1.5 text-xs text-[var(--ac-ink)]"
                />
                <button
                  type="submit"
                  disabled={disabled || submitting || !freeText.trim()}
                  className="shrink-0 rounded-xl bg-[var(--ac-accent)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  Apply
                </button>
              </form>
            )
          ) : null}
        </div>

        <p className="mt-2 text-[10px] leading-relaxed text-[var(--ac-muted)]">
          Applying an option updates this draft only. Nothing is saved until you approve and confirm.
        </p>
      </section>
    </div>
  )
}
