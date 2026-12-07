/** Network-free stand-in for the Bolu provider API used by the chat header. */

export type PublicConnection = {
  id: string
  providerId: string
  name: string
  protocol: string
  authScheme: string
  baseUrl: string
  model: string
  timeoutMs: number
  maskedKey: string
  isEnabled: boolean
  verificationStatus: 'unverified' | 'verified' | 'failed'
  lastVerifiedAt: string | null
  lastTestStatus: number | null
  lastTestMessage: string | null
  discoveredModels: unknown[]
  modelsFetchedAt: string | null
  allowedModels: string[]
  metadata?: Record<string, unknown>
  inPool: boolean
}

const CONNECTION: PublicConnection = {
  id: 'conn-visual',
  providerId: 'openai',
  name: 'Visual Studio',
  protocol: 'openai',
  authScheme: 'bearer',
  baseUrl: 'https://api.example.invalid/v1',
  model: 'gpt-4o-mini',
  timeoutMs: 30000,
  maskedKey: 'sk-...visual',
  isEnabled: true,
  verificationStatus: 'verified',
  lastVerifiedAt: null,
  lastTestStatus: 200,
  lastTestMessage: 'OK',
  discoveredModels: [],
  modelsFetchedAt: null,
  allowedModels: ['gpt-4o-mini'],
  metadata: { enabledModels: ['gpt-4o-mini'] },
  inPool: true,
}

export const boluProviderApi = {
  getStatus: async () => ({
    connections: [CONNECTION],
    routing: { primaryConnectionId: CONNECTION.id },
    schemaReady: true,
    runtime: { provider: 'openai', model: 'gpt-4o-mini' },
    inApp: {},
    activeSource: 'database',
    envFallback: { configured: false },
  }),
}
