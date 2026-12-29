import type { Introducer, PeerLinks } from '@open-pencil/collab/hosting'

import { appRuntimeConfig } from '@/app/runtime/config'

import { createIntroducer } from './introducer'
import { createPeerLinks } from './links'

/**
 * Free public brokers that pass sealed messages between a host and a guest until they have met.
 * Both are used at once, so one being down stops nobody.
 */
const BROKERS = ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt']
/** Tell this device its own address as others see it, and carry nothing else. */
const ADDRESS_SERVERS: readonly RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }
]

/** Browser tests meet through a broker on this device and ask nobody for addresses. */
const testBroker = import.meta.env.DEV ? appRuntimeConfig.introducerURL : null

/** What one hosted board, or one try to join one, uses to reach others. Nothing connects yet. */
export function outsideServices(): { introducer: Introducer; links: PeerLinks } {
  return {
    introducer: createIntroducer(testBroker ? [testBroker] : BROKERS),
    links: createPeerLinks(testBroker ? [] : ADDRESS_SERVERS)
  }
}
