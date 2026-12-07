/**
 * The authorization hook normally requires the app's tenant providers. The
 * harness grants every capability so the chat renders its full state.
 */
export function useAuthorization() {
  return {
    hasAuthorization: () => true,
    authorization: null,
    isLoading: false,
    error: null,
  } as any
}
