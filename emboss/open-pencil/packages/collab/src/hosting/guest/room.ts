import { COLLAB_ACTIONS } from '#collab/room/protocol'
import {
  createActionRegistry,
  type CollabMediaTransport,
  type JoinCollabRoom,
  type JoinedRoomParts
} from '#collab/room/transport'

import { VOICE_LABEL } from '../host/voice'
import type { FullReason } from '../size/budget'
import { GUEST_BOARD_LIMITS, HOST_LIMITS } from '../wire/limits'
import {
  encodeControl,
  encodeRoomMessage,
  HOST_PEER,
  isRoomAction,
  type RoomAction,
  type RoomMessage
} from '../wire/messages'
import type { LinkSession } from '../wire/session'
import type { ReloadReason } from './types'

/** This guest's open copy of the board. */
interface OpenCopy {
  readonly parts: JoinedRoomParts
  readonly registry: ReturnType<typeof createActionRegistry>
  /** The host's document this is a copy of, or 0 until it has opened with one. */
  board: number
  joined: (peerId: string) => void
  left: (peerId: string) => void
  heard: (track: MediaStreamTrack, peerId: string) => void
  /** The people on the board it knows of now: the host while connected, and the other guests. */
  readonly peers: Set<string>
  /** Counts each time it was opened with the host; 0 while it is not. */
  seat: number
  /** Whether the host has everything this copy held when it was opened. */
  caughtUp: boolean
  /** Whether the host's copy has to replace it, after which it sends and takes nothing. */
  stale: boolean
  /** The limit an edit went past, once the host says so, just before it has it reload. */
  full: FullReason | null
}

export interface GuestRoomOptions {
  carriesAudio: boolean
  onReload: (reason: ReloadReason, limit?: FullReason) => void
  /** The host sent a copy of the board that this app cannot read. */
  onUnreadable: () => void
}

/** The host answers as soon as the board is open; until then the room counts as being found. */
const DISCOVERY_MS = 3000

/**
 * The board's room on a guest's side: everything travels over the one connection to the host, and
 * the other guests show as peers of their own.
 */
export function createGuestRoom({ carriesAudio, onReload, onUnreadable }: GuestRoomOptions) {
  let copy: OpenCopy | null = null
  let session: LinkSession | null = null
  let board = 0
  let seats = 0
  /** Whom the room sends this guest's voice to, though it goes to the host once. */
  const listeners = new Set<string>()
  let speaking: MediaStreamTrack | null = null
  const voices = new Map<string, MediaStreamTrack>()

  const media = () => session?.link.media ?? null

  function send(open: OpenCopy, action: RoomAction, data: Uint8Array, peer = '') {
    if (!session || open.seat === 0) return
    const message = encodeRoomMessage({ seat: open.seat, action, peer, data })
    if (action === COLLAB_ACTIONS.awareness) session.sendAhead(message, `${action} ${peer}`)
    else session.send(message)
  }

  function part(open: OpenCopy, peerId: string) {
    if (!open.peers.delete(peerId)) return
    listeners.delete(peerId)
    open.left(peerId)
  }

  function closeSeat(open: OpenCopy) {
    open.seat = 0
    open.caughtUp = false
    for (const peerId of Array.from(open.peers)) part(open, peerId)
  }

  function replace(open: OpenCopy, reason: ReloadReason) {
    if (open.stale) return
    open.stale = true
    closeSeat(open)
    if (reason === 'edit-refused' && open.full) onReload('too-large', open.full)
    else onReload(reason)
  }

  /** Opens this guest's copy with the host, once both have the board and are connected. */
  function openSeat() {
    if (!copy || copy.stale || !session || board === 0) return
    if (copy.board !== 0 && copy.board !== board) {
      replace(copy, 'board-replaced')
      return
    }
    copy.board = board
    copy.seat = ++seats
    copy.caughtUp = false
    const { clientID: clientId } = copy.parts.ydoc
    session.sendAhead(encodeControl({ type: 'open', seat: copy.seat, board, clientId }))
    copy.peers.add(HOST_PEER)
    copy.joined(HOST_PEER)
    for (const [peerId, voice] of voices) copy.heard(voice, peerId)
  }

  function sendAction(open: OpenCopy, namespace: string, data: Uint8Array, peerId?: string) {
    if (copy !== open || !isRoomAction(namespace)) return
    const toHost = peerId === undefined || peerId === HOST_PEER
    switch (namespace) {
      case COLLAB_ACTIONS.awareness:
        send(open, namespace, data, toHost ? '' : peerId)
        return
      case COLLAB_ACTIONS.syncReply:
        if (!toHost) return
        send(open, namespace, data)
        open.caughtUp = true
        return
      case COLLAB_ACTIONS.syncStep1:
        if (toHost) send(open, namespace, data)
        return
      case COLLAB_ACTIONS.yjsUpdate:
        // What changes before the host asks for this copy's changes is in the answer to that.
        if (!open.caughtUp) return
        if (data.length > HOST_LIMITS.messageBytes) replace(open, 'edit-refused')
        else send(open, namespace, data)
        break
      // The host shares what its agents preview; it takes no guest's.
      case COLLAB_ACTIONS.agentPreview:
    }
  }

  const voiceTransport: CollabMediaTransport = {
    addTrack(track, _stream, peerId) {
      listeners.add(peerId)
      if (speaking === track) return
      speaking = track
      media()?.send(VOICE_LABEL, track)
    },
    removeTrack(_track, peerId) {
      listeners.delete(peerId)
      if (listeners.size > 0 || !speaking) return
      speaking = null
      media()?.stop(VOICE_LABEL)
    },
    replaceTrack(_previous, next, peerId) {
      voiceTransport.addTrack(next, new MediaStream(), peerId)
    },
    onPeerTrack(handler) {
      if (copy) copy.heard = handler
    },
    connection: () => media()?.connection()
  }

  const joinRoom: JoinCollabRoom = (_roomId, parts) => {
    if (!parts) throw new Error("A guest's copy of a board needs its document")
    if (copy) throw new Error('This board is open already')
    const registry = createActionRegistry((namespace, data, peerId) =>
      sendAction(opened, namespace, data, peerId)
    )
    const opened: OpenCopy = {
      parts,
      registry,
      board: 0,
      joined: () => undefined,
      left: () => undefined,
      heard: () => undefined,
      peers: new Set(),
      seat: 0,
      caughtUp: false,
      stale: false,
      full: null
    }
    copy = opened
    // The room finishes setting itself up before anyone is in it.
    queueMicrotask(() => {
      if (copy === opened) openSeat()
    })
    return {
      makeAction: registry.makeAction,
      onPeerJoin(handler) {
        opened.joined = handler
      },
      onPeerLeave(handler) {
        opened.left = handler
      },
      signalingConnected: () => session !== null,
      discoveryMs: DISCOVERY_MS,
      media: carriesAudio ? voiceTransport : null,
      replyLimits: GUEST_BOARD_LIMITS,
      purse: null,
      onUnreadable() {
        if (copy === opened) onUnreadable()
      },
      async leave() {
        if (copy !== opened) return
        if (opened.seat !== 0) {
          session?.sendAhead(encodeControl({ type: 'close', seat: opened.seat }))
        }
        registry.clear()
        copy = null
        listeners.clear()
        if (speaking) media()?.stop(VOICE_LABEL)
        speaking = null
      }
    }
  }

  return {
    joinRoom,
    /** The connection to the host is up, and this guest is on the board. */
    connect(next: LinkSession) {
      session = next
      next.link.media?.onTrack((label, track) => {
        if (session !== next) return
        if (!track) voices.delete(label)
        else {
          voices.set(label, track)
          copy?.heard(track, label)
        }
      })
    },
    disconnect() {
      session = null
      board = 0
      speaking = null
      voices.clear()
      if (copy) closeSeat(copy)
    },
    /** The host has another document open, or with 0 none. */
    setBoard(next: number) {
      board = next
      if (board === 0) {
        if (copy) closeSeat(copy)
      } else openSeat()
    },
    setPeers(seat: number, peers: readonly string[]) {
      if (!copy || copy.seat !== seat) return
      const now = new Set([HOST_PEER, ...peers])
      for (const peerId of Array.from(copy.peers)) if (!now.has(peerId)) part(copy, peerId)
      for (const peerId of now) {
        if (copy.peers.has(peerId)) continue
        copy.peers.add(peerId)
        copy.joined(peerId)
        const voice = voices.get(peerId)
        if (voice) copy.heard(voice, peerId)
      }
    },
    noteFull(seat: number, limit: FullReason) {
      if (copy?.seat === seat) copy.full = limit
    },
    isSeat: (seat: number) => copy?.seat === seat,
    reload(seat: number, reason: ReloadReason) {
      if (copy?.seat === seat) replace(copy, reason)
    },
    receive({ seat, action, peer, data }: RoomMessage) {
      // Each entry of these takes many times its size once read.
      const listed = action === COLLAB_ACTIONS.awareness || action === COLLAB_ACTIONS.syncStep1
      if (listed && data.length > HOST_LIMITS.stateVectorBytes) return
      if (copy && seat !== 0 && copy.seat === seat) {
        copy.registry.deliver(action, data, peer || HOST_PEER)
      }
    }
  }
}
