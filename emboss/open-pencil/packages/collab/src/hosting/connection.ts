/**
 * The public service that introduces a guest to a host. It carries short sealed messages under
 * topic names that say nothing about the board, and sees neither the link nor the content. Once
 * two sides have met, everything goes over their own connection.
 */
export interface Introducer {
  /**
   * Sends a message to whoever follows `topic` now. It may be lost, repeated, or reordered, and
   * is dropped while the service cannot be reached: hosting repeats what matters.
   */
  publish(topic: string, message: Uint8Array): void
  /** Follows a topic, across reconnects of the service; returns the unsubscribe. */
  subscribe(topic: string, handler: (message: Uint8Array) => void): () => void
  /** Whether a message published now would leave this device. */
  connected(): boolean
  /** Follows `connected` changing; returns the unsubscribe. */
  onChange(handler: () => void): () => void
  /** Drops every topic and connection for good. Hosting calls it when it ends. */
  close(): void
}

/** Audio on one connection. Tracks are told apart by label: whose voice it is. */
export interface LinkMedia {
  /** Sends a track under a label, in place of the one sent under it before. */
  send(label: string, track: MediaStreamTrack): void
  stop(label: string): void
  /** Calls back with each track the other side sends, and with null when it stops. */
  onTrack(handler: (label: string, track: MediaStreamTrack | null) => void): void
  /** The connection itself, where audio levels are read. */
  connection(): RTCPeerConnection | undefined
}

/** One open, direct, encrypted connection between a guest and the host: reliable and in order. */
export interface PeerLink {
  /** Sends one message of at most `MAX_LINK_CHUNK_BYTES`; does nothing once closed. */
  send(chunk: Uint8Array): void
  /** Bytes handed to `send` that have not left this device yet. */
  waiting(): number
  /** Calls back each time `waiting` has fallen to `LINK_DRAINED_BYTES` or less. */
  onDrain(handler: () => void): void
  /** Takes the one receiver of messages. Those that arrive before it is set wait for it. */
  onMessage(handler: (chunk: Uint8Array) => void): void
  /** Calls back once when the connection ends, whichever side ended it; at once if it has. */
  onClose(handler: () => void): void
  /** Null when this connection carries no audio. */
  readonly media: LinkMedia | null
  close(): void
}

/** One side's part in making a connection. */
export interface PendingLink {
  /** This side's SDP, with every candidate already in it. */
  readonly description: string
  /** Settles once messages can be sent; rejects when the two sides cannot connect. */
  readonly opened: Promise<PeerLink>
  /** Gives up; `opened` rejects. Does nothing once it has settled. */
  close(): void
}

/** The guest's part, which waits for the host's answer. */
export interface OfferedLink extends PendingLink {
  accept(answer: string): Promise<void>
}

/** Makes connections: WebRTC in the app, memory in tests. The guest offers, the host answers. */
export interface PeerLinks {
  /** Whether links carry audio, so people can be in a call. */
  readonly carriesAudio: boolean
  offer(): Promise<OfferedLink>
  /** Rejects when `offer` cannot be used. */
  answer(offer: string): Promise<PendingLink>
}

/** The most hosting puts in one `send`; every browser's data channels take this much. */
export const MAX_LINK_CHUNK_BYTES = 64 * 1024
/** How little may be waiting when a link says it has drained. */
export const LINK_DRAINED_BYTES = 256 * 1024
