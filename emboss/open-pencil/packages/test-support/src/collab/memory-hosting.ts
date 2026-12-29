import type {
  Introducer,
  LinkMedia,
  OfferedLink,
  PeerLink,
  PeerLinks,
  PendingLink
} from '@open-pencil/collab/hosting'

/** A message as the introduction service sees it. */
export type IntroducedMessage = { topic: string; message: Uint8Array }

/** The introduction service in memory: each `connect` is one device on it. */
export interface MemoryIntroducerService {
  connect(): Introducer
  /** Takes the service down or back up for everyone. */
  setOnline(online: boolean): void
  /** Everything published so far, as someone watching the service sees it. */
  readonly published: readonly IntroducedMessage[]
  /** Publishes as a stranger would. */
  inject(topic: string, message: Uint8Array): void
  /** How many topics are followed now. */
  followed(): number
}

export function createMemoryIntroducer(): MemoryIntroducerService {
  const topics = new Map<string, Set<(message: Uint8Array) => void>>()
  const watchers = new Set<() => void>()
  const published: IntroducedMessage[] = []
  let online = true

  function inject(topic: string, message: Uint8Array) {
    const copy = message.slice()
    published.push({ topic, message: copy })
    queueMicrotask(() => {
      if (!online) return
      for (const handler of Array.from(topics.get(topic) ?? [])) handler(copy.slice())
    })
  }

  return {
    published,
    inject,
    followed: () => topics.size,
    setOnline(next) {
      if (online === next) return
      online = next
      for (const watcher of Array.from(watchers)) watcher()
    },
    connect() {
      const undo = new Set<() => void>()
      let closed = false
      const keep = (stop: () => void) => {
        undo.add(stop)
        return () => {
          if (undo.delete(stop)) stop()
        }
      }
      return {
        publish(topic, message) {
          if (online && !closed) inject(topic, message)
        },
        subscribe(topic, handler) {
          if (closed) return () => undefined
          const handlers = topics.get(topic) ?? new Set()
          topics.set(topic, handlers)
          handlers.add(handler)
          return keep(() => {
            handlers.delete(handler)
            if (handlers.size === 0) topics.delete(topic)
          })
        },
        connected: () => online && !closed,
        onChange(handler) {
          watchers.add(handler)
          return keep(() => watchers.delete(handler))
        },
        close() {
          closed = true
          for (const stop of undo) stop()
          undo.clear()
        }
      }
    }
  }
}

/** Direct connections in memory, between the `PeerLinks` it hands out. */
export interface MemoryPeerLinks {
  /** One device's way to connect; `carriesAudio` is true unless turned off. */
  device(options?: { carriesAudio?: boolean }): PeerLinks
  /** Whether two devices can reach each other; off is a strict router between them. */
  setReachable(reachable: boolean): void
  /** Drops every open connection at once, as when the network goes away. */
  cutAll(): void
  /** How many connections are open now. */
  open(): number
}

type Settle = { resolve: (link: PeerLink) => void; reject: (error: Error) => void }
type Offer = { media: boolean; settle: Settle; answered: boolean }

/** SDP enough to pass for one, with the ID the other side finds this one by. */
function sdp(id: string, address: number): string {
  const fingerprint = Array.from({ length: 32 }, () => id.slice(0, 2)).join(':')
  return [
    'v=0',
    `o=- ${Number.parseInt(id.slice(0, 8), 16)} 2 IN IP4 0.0.0.0`,
    's=-',
    't=0 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    `a=candidate:1 1 udp 2113937151 192.0.2.${address} 50000 typ host`,
    `a=ice-ufrag:${id}`,
    `a=fingerprint:sha-256 ${fingerprint}`,
    ''
  ].join('\r\n')
}

const idOf = (description: string) => /^a=ice-ufrag:(\w+)$/m.exec(description)?.[1]

type End = { link: PeerLink; receive: (chunk: Uint8Array) => void; closed: () => void }

function createEnd(other: () => End, shut: () => void, isOpen: () => boolean, audio: boolean): End {
  const early: Uint8Array[] = []
  const closeHandlers: (() => void)[] = []
  let receiver: ((chunk: Uint8Array) => void) | null = null
  let trackHandler: ((label: string, track: MediaStreamTrack | null) => void) | null = null
  const media: LinkMedia & { arrived: (label: string, track: MediaStreamTrack | null) => void } = {
    send: (label, track) => mediaOf(other())?.arrived(label, track),
    stop: (label) => mediaOf(other())?.arrived(label, null),
    onTrack(handler) {
      trackHandler = handler
    },
    connection: () => undefined,
    arrived: (label, track) => queueMicrotask(() => isOpen() && trackHandler?.(label, track))
  }
  const link: PeerLink = {
    send(chunk) {
      if (!isOpen()) return
      const copy = chunk.slice()
      queueMicrotask(() => {
        if (isOpen()) other().receive(copy)
      })
    },
    waiting: () => 0,
    onDrain: () => undefined,
    onMessage(handler) {
      receiver = handler
      for (const chunk of early.splice(0)) handler(chunk)
    },
    onClose(handler) {
      if (isOpen()) closeHandlers.push(handler)
      else queueMicrotask(handler)
    },
    media: audio ? media : null,
    close: shut
  }
  medias.set(link, media)
  return {
    link,
    receive: (chunk) => (receiver ? receiver(chunk) : early.push(chunk)),
    closed: () => {
      for (const handler of closeHandlers.splice(0)) handler()
    }
  }
}

const medias = new WeakMap<
  PeerLink,
  { arrived: (label: string, track: MediaStreamTrack | null) => void }
>()
const mediaOf = (end: End) => (end.link.media ? medias.get(end.link) : undefined)

export function createMemoryPeerLinks(): MemoryPeerLinks {
  const offers = new Map<string, Offer>()
  const answers = new Map<string, { offerId: string; media: boolean; settle: Settle }>()
  const connections = new Set<() => void>()
  let reachable = true
  let devices = 0

  const newId = () => crypto.randomUUID().replaceAll('-', '')

  function connect(offer: Offer, answer: { media: boolean; settle: Settle }) {
    if (!reachable) return
    let open = true
    const shut = () => {
      if (!open) return
      open = false
      connections.delete(shut)
      queueMicrotask(() => {
        first.closed()
        second.closed()
      })
    }
    const audio = offer.media && answer.media
    const first: End = createEnd(
      () => second,
      shut,
      () => open,
      audio
    )
    const second: End = createEnd(
      () => first,
      shut,
      () => open,
      audio
    )
    connections.add(shut)
    offer.settle.resolve(first.link)
    answer.settle.resolve(second.link)
  }

  function pending(description: string, drop: () => void): [PendingLink, Settle] {
    const { promise, resolve, reject } = Promise.withResolvers<PeerLink>()
    // Whoever gave up on the connection may no longer be waiting for it.
    promise.catch(() => undefined)
    const close = () => {
      drop()
      reject(new Error('Closed before connecting'))
    }
    return [
      { description, opened: promise, close },
      { resolve, reject }
    ]
  }

  return {
    setReachable(next) {
      reachable = next
    },
    cutAll() {
      for (const shut of Array.from(connections)) shut()
    },
    open: () => connections.size,
    device({ carriesAudio = true } = {}) {
      const address = (devices++ % 250) + 1
      return {
        carriesAudio,
        async offer(): Promise<OfferedLink> {
          const id = newId()
          const [link, settle] = pending(sdp(id, address), () => offers.delete(id))
          const offer: Offer = { media: carriesAudio, settle, answered: false }
          offers.set(id, offer)
          return {
            ...link,
            async accept(description) {
              const answer = answers.get(idOf(description) ?? '')
              if (!answer || answer.offerId !== id || offer.answered) {
                throw new Error('Not an answer to this offer')
              }
              offer.answered = true
              connect(offer, answer)
            }
          }
        },
        async answer(description): Promise<PendingLink> {
          const offerId = idOf(description)
          if (!offerId) throw new Error('Not an offer')
          const id = newId()
          const [link, settle] = pending(sdp(id, address), () => answers.delete(id))
          answers.set(id, { offerId, media: carriesAudio, settle })
          return link
        }
      }
    }
  }
}
