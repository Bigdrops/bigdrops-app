/** Toasts are suppressed so they can never leak into a screenshot. */
const noop = () => {}

export const feedback = {
  success: noop,
  error: noop,
  info: noop,
  warning: noop,
  loading: noop,
  dismiss: noop,
  promise: async <T,>(value: Promise<T>) => value,
}
