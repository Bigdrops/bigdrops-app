import type { CandidateAlternative } from './routing/bolu-alternative-discovery'
import type { BoluStreamCompletion } from './bolu-stream-completion'

export class BoluIncompleteResponseError extends Error {
  readonly completion: BoluStreamCompletion

  constructor(completion: BoluStreamCompletion) {
    super(
      completion.status === 'failed'
        ? 'The AI provider reported an error before the response was complete.'
        : 'The response ended before it was complete.',
    )
    this.name = 'BoluIncompleteResponseError'
    this.completion = completion
  }
}

export class ModelUnavailableError extends Error {
  readonly code = 'MODEL_UNAVAILABLE' as const
  readonly failedConnectionId?: string
  readonly failedModelId?: string
  readonly alternatives: CandidateAlternative[]

  constructor(
    message: string,
    alternatives: CandidateAlternative[],
    failedConnectionId?: string,
    failedModelId?: string,
  ) {
    super(message)
    this.name = 'ModelUnavailableError'
    this.alternatives = alternatives
    this.failedConnectionId = failedConnectionId
    this.failedModelId = failedModelId
  }
}
