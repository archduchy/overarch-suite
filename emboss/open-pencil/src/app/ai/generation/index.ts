import {
  setImageGenerator,
  setVectorGenerator,
  type ImageGenerator,
  type VectorGenerator
} from '@open-pencil/core/tools'

import { modelConnectionCredentialStore } from '@/app/ai/models/runtime'
import type { AIModelConnection } from '@/app/ai/models/types'
import { chatGPTImageGenerator, imageGenerationFetch } from '@/app/ai/providers/chatgpt/generation'

type GeneratorConnection = Pick<AIModelConnection, 'id' | 'providerID'>

interface Generators {
  image: ImageGenerator | null
  vector: VectorGenerator | null
}

/** What the Design model's provider generates with; nothing for a provider without generation. */
export function generatorsFor(connection: GeneratorConnection): Generators {
  if (connection.providerID !== 'chatgpt') return { image: null, vector: null }
  const store = modelConnectionCredentialStore(connection.id)
  return { image: chatGPTImageGenerator(store, { fetch: imageGenerationFetch() }), vector: null }
}

/**
 * Points `generate_image` and `generate_vector` at what the Design model's provider generates
 * with: the person's ChatGPT plan for images, and otherwise nothing, for the built-in chat and for
 * agents reaching OpenPencil's tools alike.
 */
export function refreshGenerators(connection: GeneratorConnection | null): void {
  const generators = connection ? generatorsFor(connection) : null
  setImageGenerator(generators?.image ?? null)
  setVectorGenerator(generators?.vector ?? null)
}
