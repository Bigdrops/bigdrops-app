/**
 * Supabase is replaced in the visual harness: the screenshots must never touch
 * the network or a real session.
 */
export const supabase = {
  auth: {
    getUser: async () => ({
      data: {
        user: {
          id: 'user-visual',
          email: 'visual@bouxre.test',
          user_metadata: { full_name: 'Visual Tester' },
        },
      },
      error: null,
    }),
    onAuthStateChange: () => ({
      data: { subscription: { unsubscribe: () => {} } },
    }),
  },
} as any
