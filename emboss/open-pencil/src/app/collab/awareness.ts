import { parsePeer } from '@/app/presence/schema'

import type { RemotePeer } from './types'

/** People in the room other than us, validated: awareness comes from other browsers. */
export function buildRemotePeers(
  states: Map<number, Record<string, unknown>>,
  localClientId: number
): RemotePeer[] {
  return [...states].flatMap(([clientId, state]) =>
    clientId === localClientId ? [] : (parsePeer(clientId, state) ?? [])
  )
}
