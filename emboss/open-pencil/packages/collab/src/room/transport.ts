import type { Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'

import type { RoomPurse } from '../settling'

export type CollabActionReceiver = (data: Uint8Array, peerId: string) => void
export type CollabAction = [
  send: (data: Uint8Array, peerId?: string) => void,
  receive: (handler: CollabActionReceiver) => void
]

/** Audio between peers in a room, for voice calls. */
export interface CollabMediaTransport {
  /** Starts sending a local track to one peer. */
  addTrack(track: MediaStreamTrack, stream: MediaStream, peerId: string): void
  removeTrack(track: MediaStreamTrack, peerId: string): void
  /** Swaps what a peer receives without renegotiating, as when the microphone changes. */
  replaceTrack(previous: MediaStreamTrack, next: MediaStreamTrack, peerId: string): void
  onPeerTrack(handler: (track: MediaStreamTrack, peerId: string) => void): void
  /** The connection to a peer, where its audio levels are read. */
  connection(peerId: string): RTCPeerConnection | undefined
}

/** The most a peer's copy of the whole document may unpack to, and the values it may spell. */
export interface ReplyLimits {
  readonly bytes: number
  readonly values: number
}

export interface CollabRoomTransport {
  makeAction(namespace: string): CollabAction
  onPeerJoin(handler: (peerId: string) => void): void
  onPeerLeave(handler: (peerId: string) => void): void
  /**
   * Whether this peer has reached the service that introduces peers to each other, so that
   * silence from the room means nobody is in it rather than that nobody could hear us yet.
   */
  signalingConnected(): boolean
  /** How long after reaching that service everyone already in the room has met this peer. */
  readonly discoveryMs: number
  /** Null where the transport carries no media, so people can be in a call but not heard. */
  readonly media: CollabMediaTransport | null
  /** Where a document can be larger than any single edit; without it, the limits are the same. */
  readonly replyLimits?: ReplyLimits
  /**
   * What this peer may write for changes others made: where it keeps the document for all of them,
   * it alone makes sure of what follows from them, and null for one that leaves this to it.
   */
  readonly purse?: RoomPurse | null
  /** Told of a copy of the document that could not be read, so this peer has none. */
  onUnreadable?(peerId: string): void
  leave(): Promise<void>
}

/** The room's own parts, for a transport that judges what it lets into them, as a hosted board's. */
export interface JoinedRoomParts {
  readonly ydoc: Y.Doc
  readonly awareness: Awareness
}

export type JoinCollabRoom = (roomId: string, parts?: JoinedRoomParts) => CollabRoomTransport

/** Names room channels on a transport and delivers what arrives on each to its one receiver. */
export function createActionRegistry(
  send: (namespace: string, data: Uint8Array, peerId?: string) => void
) {
  const receivers = new Map<string, CollabActionReceiver>()
  return {
    makeAction: (namespace: string): CollabAction => [
      (data, peerId) => send(namespace, data, peerId),
      (handler) => {
        if (receivers.has(namespace)) {
          throw new Error(`Collaboration action ${namespace} is already registered`)
        }
        receivers.set(namespace, handler)
      }
    ],
    deliver(namespace: string, data: Uint8Array, peerId: string) {
      receivers.get(namespace)?.(data, peerId)
    },
    clear() {
      receivers.clear()
    }
  }
}
