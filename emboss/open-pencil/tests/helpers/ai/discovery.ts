import { createAgentDiscovery as createDiscovery } from '@/app/ai/agents/setup/discovery'

export type { DetectedAgent } from '@/app/ai/agents/setup/discovery'

/** Discovery as a build whose companions a registry publishes runs it, which Emboss's does not. */
export function createAgentDiscovery(options: Parameters<typeof createDiscovery>[0]) {
  return createDiscovery({ companionsPublished: true, ...options })
}
