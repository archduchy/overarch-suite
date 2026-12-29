import { COLLAB_ACTIONS, decodeRoomUpdate, encodeSyncReplyFromUpdate } from '#collab/room/protocol'
import {
  createActionRegistry,
  type CollabMediaTransport,
  type JoinCollabRoom,
  type JoinedRoomParts
} from '#collab/room/transport'
import * as Y from 'yjs'

import type { Color } from '@open-pencil/scene-graph/primitives'

import type { LinkMedia } from '../connection'
import { announcesChanges, createEditGate, type EditGate } from '../gate'
import { heldLayers } from '../gate/held'
import { shownLayers } from '../gate/shown'
import type { FileValues } from '../gate/storable'
import {
  createBudget,
  SIZE_LIMITS,
  type Budget,
  type FullReason,
  type SizeLimits
} from '../size/budget'
import { createTally, type Tally } from '../size/tally'
import { releaseTexts } from '../size/texts'
import type { BoardRole } from '../types'
import { HOST_LIMITS, type Allowance } from '../wire/limits'
import {
  encodeControl,
  encodeRoomMessage,
  HOST_PEER,
  isRoomAction,
  latestKey,
  type RoomAction,
  type RoomMessage
} from '../wire/messages'
import type { LinkSession } from '../wire/session'
import { findAddedLayers } from './added'
import { commentAuthors } from './authors'
import { createOlderApps } from './older-apps'
import { readGuestPresence } from './presence'
import { createReceipts, isStateVector, type Receipts, type ReceiptTiming } from './receipts'
import { createSizeNews, type SizedSeat, type SizeNewsOptions } from './sizes'
import { createSpending, type Spending } from './spending'
import { createVoiceRelay, VOICE_LABEL } from './voice'

/** Someone on the board, as its room needs to know them. */
export interface RoomGuest {
  readonly id: string
  readonly name: string
  readonly color: Color | undefined
  readonly role: BoardRole
  readonly session: LinkSession | null
  /** Whether their app takes a board of any size guests can make. */
  readonly takesLargeBoards: boolean
}

/** One guest's open copy of the board. */
interface Seat extends SizedSeat {
  readonly clientId: number
  readonly gate: EditGate
  readonly receipts: Receipts
  state: Record<string, unknown> | null
}

/** The document the host has open now. */
interface OpenBoard {
  readonly number: number
  readonly parts: JoinedRoomParts
  readonly registry: ReturnType<typeof createActionRegistry>
  /** Whose client each one was that ever edited this document. */
  readonly owners: Map<number, string>
  /** What each guest is known to have of this document, on whichever connection. */
  readonly receipts: Map<string, Receipts>
  readonly tally: Tally
  readonly budget: Budget
  joined: (peerId: string) => void
  left: (peerId: string) => void
  heard: (track: MediaStreamTrack, peerId: string) => void
}

export interface HostedRoomOptions<Guest extends RoomGuest> {
  carriesAudio: boolean
  file: FileValues
  /** The host opened a document, or closed the one it had. */
  onBoard: () => void
  /** A guest opened or closed its copy of the board. */
  onSeats: () => void
  onEditRefused: (guest: Guest, why: string) => void
  /** A guest keeps sending what is refused, or asks for too much. */
  onLimits: (guest: Guest) => void
  sizeLimits?: Partial<SizeLimits>
  onSize: SizeNewsOptions<Guest>['onSize']
  onNearFull: SizeNewsOptions<Guest>['onNearFull']
  /** An edit was turned down as there is no room for it. */
  onTooLarge: (guest: Guest, reason: FullReason) => void
  /** The board is too large for a guest's app to open. */
  onCannotOpen: (guest: Guest) => void
  /** How often guests are asked what they have, where a test cannot wait that long. */
  receiptTiming?: Partial<ReceiptTiming>
}

/** What became of an edit, or of an answer: the guest may have lost its place over it. */
type Taking = 'judged' | 'early' | 'out'

/** Host and guests are in one place, so nobody is found late. */
const DISCOVERY_MS = 0
const NO_CHANGES = encodeSyncReplyFromUpdate(
  Y.encodeStateAsUpdateV2(new Y.Doc()),
  Y.encodeStateVector(new Y.Doc())
)

/**
 * The board's room on the host's side: it judges what each guest sends before the host's document
 * takes it, and passes what was taken on to the other guests.
 */
export function createHostedRoom<Guest extends RoomGuest>({
  carriesAudio,
  file,
  onBoard,
  onSeats,
  onEditRefused,
  onLimits,
  sizeLimits,
  onSize,
  onNearFull,
  onTooLarge,
  onCannotOpen,
  receiptTiming
}: HostedRoomOptions<Guest>) {
  const seats = new Map<Guest, Seat>()
  const spending = new WeakMap<Guest, Spending>()
  const watchedMedia = new WeakSet<LinkMedia>()
  /** Connections with a copy of the board on its way, and what was asked for meanwhile. */
  const replying = new WeakMap<LinkSession, { next: RoomMessage | null }>()
  const limits: SizeLimits = { ...SIZE_LIMITS, ...sizeLimits }
  let board: OpenBoard | null = null
  let boards = 0
  const sizes = createSizeNews({ seats, budget: () => board?.budget ?? null, onSize, onNearFull })
  /** Everyone who signed a comment in a document that was open here. */
  const signed = new Set<string>()

  function authors(): ReadonlySet<string> {
    if (board) for (const author of commentAuthors(board.parts.ydoc)) signed.add(author)
    return signed
  }

  const guestById = (id: string) => Array.from(seats.keys()).find((guest) => guest.id === id)
  const voices = createVoiceRelay({
    guests: () => Array.from(seats.keys(), (guest) => guest.id),
    inCall: (id) => {
      const guest = guestById(id)
      return guest !== undefined && !!seats.get(guest)?.state?.voice
    },
    mediaOf: (id) => guestById(id)?.session?.link.media ?? null
  })

  function spendingOf(guest: Guest): Spending {
    const spent = spending.get(guest) ?? createSpending()
    spending.set(guest, spent)
    return spent
  }

  const olderApps = createOlderApps<Guest>(sendNow)
  const { send } = olderApps

  function sendNow(guest: Guest, action: RoomAction, data: Uint8Array, from: string) {
    const seat = seats.get(guest)
    const { session } = guest
    if (!seat || !session) return
    const message = encodeRoomMessage({ seat: seat.number, action, peer: from, data })
    if (action === COLLAB_ACTIONS.syncReply) sendCopy(guest, session, message)
    else if (action === COLLAB_ACTIONS.awareness || action === COLLAB_ACTIONS.agentPreview) {
      session.sendAhead(message, latestKey(action, from))
    } else session.send(message)
    if (action === COLLAB_ACTIONS.syncStep1) seat.receipts.asked()
    else if (action === COLLAB_ACTIONS.syncReply) seat.receipts.given()
    else if (action === COLLAB_ACTIONS.yjsUpdate) seat.receipts.changed()
  }

  /** Sends what a guest lacks of the board, which can be all of it, and one at a time. */
  function sendCopy(guest: Guest, session: LinkSession, message: Uint8Array) {
    const reply: { next: RoomMessage | null } = { next: null }
    replying.set(session, reply)
    session.send(message, () => {
      replying.delete(session)
      if (reply.next && guest.session === session) receive(guest, reply.next)
    })
  }

  function relay(from: Guest, action: RoomAction, data: Uint8Array) {
    for (const guest of Array.from(seats.keys())) {
      if (guest !== from) send(guest, action, data, from.id)
    }
  }

  function announcePeers() {
    for (const [guest, seat] of seats) {
      const peers = Array.from(seats.keys(), (other) => other.id).filter((id) => id !== guest.id)
      guest.session?.sendAhead(encodeControl({ type: 'peers', seat: seat.number, peers }))
    }
  }

  function close(guest: Guest) {
    olderApps.closed(guest)
    const seat = seats.get(guest)
    if (!seat) return
    seat.receipts.closed()
    seats.delete(guest)
    board?.left(guest.id)
    voices.update()
    announcePeers()
    onSeats()
  }

  /** Has a guest take the host's copy anew in place of its own. */
  function reload(
    guest: Guest,
    seat: number,
    reason: 'edit-refused' | 'view-only',
    allowance: 'refusals' | 'tooLarge' = 'refusals'
  ) {
    close(guest)
    const { session } = guest
    const tell = () => session?.sendAhead(encodeControl({ type: 'reload', seat, reason }))
    const mayGoOn = spendingOf(guest)[allowance].take()
    // An app of before answers others' variables for its person, who did not send too much.
    if (!mayGoOn && allowance === 'tooLarge' && olderApps.mayAnswer(guest))
      olderApps.reopenLater(guest, tell)
    else {
      tell()
      if (!mayGoOn) onLimits(guest)
    }
  }

  /** Turns an edit down that there is no room for, as the guest's app did not know. */
  function turnDown(guest: Guest, seat: number, reason: FullReason) {
    onTooLarge(guest, reason)
    guest.session?.sendAhead(encodeControl({ type: 'full', seat, reason }))
    reload(guest, seat, 'edit-refused', 'tooLarge')
  }

  function refuse(guest: Guest, seat: number, why: string) {
    onEditRefused(guest, why)
    reload(guest, seat, 'edit-refused')
  }

  /** Follows the voice arriving on a guest's connection. */
  function listenTo(guest: Guest) {
    const media = guest.session?.link.media
    if (!media || watchedMedia.has(media)) return
    watchedMedia.add(media)
    media.onTrack((label, track) => {
      // A voice on a connection the guest has replaced since is not the guest's any more.
      if (label !== VOICE_LABEL || guest.session?.link.media !== media) return
      voices.hear(guest.id, track)
      if (track && seats.has(guest)) board?.heard(track, guest.id)
    })
  }

  /** Whether a client may stand for a guest: nobody else's, and in the document only as its own. */
  function mayOwn(open: OpenBoard, guest: Guest, clientId: number): boolean {
    const owner = open.owners.get(clientId)
    if (owner !== undefined) return owner === guest.id
    const { ydoc } = open.parts
    return clientId !== ydoc.clientID && Y.getState(ydoc.store, clientId) === 0
  }

  /** Follows what a guest has of the open document, from when it first opened it. */
  function receiptsOf(open: OpenBoard, guest: Guest, person: EditGate['person']): Receipts {
    const found = open.receipts.get(guest.id)
    if (found) return found
    const { ydoc } = open.parts
    const made = createReceipts({
      person,
      snapshot: () => heldLayers(ydoc).snapshot(),
      ask() {
        const now = guestById(guest.id)
        if (board === open && now?.role === 'edit')
          send(now, COLLAB_ACTIONS.syncStep1, Y.encodeStateVector(ydoc))
      },
      timing: receiptTiming
    })
    open.receipts.set(guest.id, made)
    return made
  }

  function open(guest: Guest, wanted: { seat: number; board: number; clientId: number }): void {
    // One for a document closed since is answered by the news of the one open now.
    if (!board || wanted.board !== board.number) return
    if (!spendingOf(guest).syncs.take()) {
      onLimits(guest)
      return
    }
    close(guest)
    const { ydoc } = board.parts
    if (!mayOwn(board, guest, wanted.clientId)) {
      refuse(guest, wanted.seat, 'It opened the board as someone else')
      return
    }
    if (!board.budget.canOpen(guest.takesLargeBoards)) {
      onCannotOpen(guest)
      return
    }
    board.owners.set(wanted.clientId, guest.id)
    const { clientId } = wanted
    const gate = createEditGate({
      ydoc,
      clientId,
      personId: guest.id,
      author: guest.name,
      file,
      room: board.budget.roomOf(guest.id)
    })
    const receipts = receiptsOf(board, guest, gate.person)
    seats.set(guest, { number: wanted.seat, clientId, gate, receipts, state: null, told: null })
    receipts.opened()
    listenTo(guest)
    announcePeers()
    board.joined(guest.id)
    const voice = voices.voiceOf(guest.id)
    if (voice) board.heard(voice, guest.id)
    onSeats()
    sizes.tell()
  }

  /** Asks a guest for the edits the host lacks, unless the answer to that is still to come. */
  function askForMissing(open: OpenBoard, guest: Guest, seat: Seat) {
    if (seat.receipts.isAsked()) return
    if (!spendingOf(guest).syncs.take()) onLimits(guest)
    else send(guest, COLLAB_ACTIONS.syncStep1, Y.encodeStateVector(open.parts.ydoc))
  }

  /**
   * Judges an edit and has the document and the other guests take what of it is new, or answers
   * why not. `startedAt` is when reading it began.
   */
  function takeEdit(
    open: OpenBoard,
    guest: Guest,
    seat: Seat,
    update: Uint8Array,
    startedAt = performance.now()
  ): Taking {
    // Someone who may only look has nothing to say but which removals they know of, so what
    // brings more is turned down unread.
    if (guest.role === 'view' && announcesChanges(update)) {
      reload(guest, seat.number, 'view-only')
      return 'out'
    }
    const verdict = seat.gate.judge(update)
    if (verdict.kind === 'unchanged') {
      // The time itself is counted already, as for everything that is read.
      const more = (performance.now() - startedAt) * (HOST_LIMITS.idleWorkCost - 1)
      spendingOf(guest).work[guest.role].spend(more)
      return 'judged'
    }
    if (guest.role === 'view') {
      reload(guest, seat.number, 'view-only')
      return 'out'
    }
    if (verdict.kind === 'early') return 'early'
    if (verdict.kind === 'refused') {
      refuse(guest, seat.number, verdict.why)
      return 'out'
    }
    if (verdict.kind === 'too-large') {
      turnDown(guest, seat.number, verdict.reason)
      return 'out'
    }
    seat.told = null
    try {
      open.registry.deliver(COLLAB_ACTIONS.yjsUpdate, verdict.update, guest.id)
    } finally {
      // The document has it even if something that follows its changes fails.
      relay(guest, COLLAB_ACTIONS.yjsUpdate, verdict.update)
    }
    return 'judged'
  }

  function takeSyncReply(open: OpenBoard, guest: Guest, seat: Seat, data: Uint8Array) {
    // A small reply can unpack to a large one, and there is one for each time the host asks.
    if (!spendingOf(guest).syncs.take()) {
      onLimits(guest)
      return
    }
    const startedAt = performance.now()
    const limit = guest.role === 'view' ? HOST_LIMITS.viewerReplyBytes : HOST_LIMITS.messageBytes
    let update: Uint8Array | null
    try {
      update = decodeRoomUpdate(data, { limit, compressed: true })
    } catch {
      update = null
    }
    if (!update) {
      refuse(guest, seat.number, 'Its copy of the board could not be read')
      return
    }
    // The room still hears that the guest has answered, by a reply without changes.
    const taking = takeEdit(open, guest, seat, update, startedAt)
    if (taking === 'out') return
    seat.receipts.answered(taking === 'judged')
    if (taking === 'early') askForMissing(open, guest, seat)
    open.registry.deliver(COLLAB_ACTIONS.syncReply, NO_CHANGES, guest.id)
  }

  function takePresence(open: OpenBoard, guest: Guest, seat: Seat, message: RoomMessage) {
    const presence = readGuestPresence(message.data, seat.clientId, guest.name, guest.color)
    if (!presence) return
    seat.state = presence.state
    open.registry.deliver(COLLAB_ACTIONS.awareness, presence.update, guest.id)
    if (message.peer === '') relay(guest, COLLAB_ACTIONS.awareness, presence.update)
    else {
      const target = guestById(message.peer)
      if (target && target !== guest) {
        send(target, COLLAB_ACTIONS.awareness, presence.update, guest.id)
      }
    }
    voices.update()
  }

  /** A guest says what it has, and is given the rest. */
  function takeQuestion(open: OpenBoard, guest: Guest, seat: Seat, message: RoomMessage) {
    const reply = guest.session && replying.get(guest.session)
    if (reply) {
      // Copies of the board do not pile up: the last question is answered after this answer.
      reply.next = message
      return
    }
    if (!spendingOf(guest).syncs.take()) {
      onLimits(guest)
      return
    }
    if (!isStateVector(message.data)) return
    seat.receipts.says(Y.decodeStateVector(message.data))
    open.registry.deliver(COLLAB_ACTIONS.syncStep1, message.data, guest.id)
  }

  function receive(guest: Guest, message: RoomMessage) {
    const seat = seats.get(guest)
    // What was sent before the guest opened the board anew counts no more.
    if (!board || !seat || message.seat !== seat.number) return
    switch (message.action) {
      case COLLAB_ACTIONS.yjsUpdate:
        if (takeEdit(board, guest, seat, message.data) === 'early')
          askForMissing(board, guest, seat)
        return
      case COLLAB_ACTIONS.syncReply:
        takeSyncReply(board, guest, seat, message.data)
        return
      case COLLAB_ACTIONS.syncStep1:
        takeQuestion(board, guest, seat, message)
        return
      case COLLAB_ACTIONS.awareness:
        takePresence(board, guest, seat, message)
        break
      // What an agent previews is the host's to share.
      case COLLAB_ACTIONS.agentPreview:
    }
  }

  const media: CollabMediaTransport = {
    addTrack(track, _stream, peerId) {
      guestById(peerId)?.session?.link.media?.send(HOST_PEER, track)
    },
    removeTrack(_track, peerId) {
      guestById(peerId)?.session?.link.media?.stop(HOST_PEER)
    },
    replaceTrack(_previous, next, peerId) {
      guestById(peerId)?.session?.link.media?.send(HOST_PEER, next)
    },
    onPeerTrack(handler) {
      if (board) board.heard = handler
    },
    connection: (peerId) => guestById(peerId)?.session?.link.media?.connection()
  }

  const joinRoom: JoinCollabRoom = (_roomId, parts) => {
    if (!parts) throw new Error('A hosted board needs its document to judge what guests send')
    if (board) throw new Error('This board is open already')
    const registry = createActionRegistry((namespace, data, peerId) => {
      if (board !== opened || !isRoomAction(namespace)) return
      for (const guest of Array.from(seats.keys())) {
        if (peerId === undefined || guest.id === peerId) send(guest, namespace, data)
      }
    })
    const { ydoc } = parts
    const owners = new Map<number, string>()
    const ownerOf = (client: number) => owners.get(client)
    // All that is there now is the host's, also what guests added before it was opened anew.
    const tally = createTally(ydoc, ownerOf)
    const opened: OpenBoard = {
      number: ++boards,
      parts,
      registry,
      owners,
      receipts: new Map(),
      tally,
      budget: createBudget(tally, limits, {
        unbuilt: () => shownLayers(ydoc).news()
      }),
      joined: () => undefined,
      left: () => undefined,
      heard: () => undefined
    }
    board = opened
    // This follows the tally, which listens since before.
    const onChanged = (change: Y.Transaction) => {
      olderApps.changed(change)
      releaseTexts(change)
      opened.budget.changed()
      sizes.changed()
    }
    ydoc.on('afterTransaction', onChanged)
    // The room finishes setting itself up before guests come in.
    queueMicrotask(() => {
      if (board === opened) onBoard()
    })
    return {
      makeAction: registry.makeAction,
      onPeerJoin(handler) {
        opened.joined = handler
      },
      onPeerLeave(handler) {
        opened.left = handler
      },
      signalingConnected: () => true,
      discoveryMs: DISCOVERY_MS,
      media: carriesAudio ? media : null,
      purse: opened.budget.purse,
      async leave() {
        if (board !== opened) return
        registry.clear()
        authors()
        board = null
        ydoc.off('afterTransaction', onChanged)
        sizes.clear()
        tally.stop()
        olderApps.stop()
        for (const seat of seats.values()) seat.receipts.closed()
        seats.clear()
        voices.update()
        onBoard()
        onSeats()
      }
    }
  }

  return {
    joinRoom,
    /** Numbers the document the host has open, or 0 while it has none. */
    board: () => board?.number ?? 0,
    /** Everyone who signed a comment or an answer in the document, deleted ones included. */
    authors,
    /** How full the board is, and one guest's part of what it may add; 1 is as much as goes. */
    fullness: () => board?.budget.fullness() ?? 0,
    shareOf: (guest: Guest) => board?.budget.shareOf(guest.id) ?? 0,
    /** What someone who is or was here added since the board was opened. */
    layersAddedBy(guestId: string): string[] {
      if (!board) return []
      const { owners, parts } = board
      return findAddedLayers(parts.ydoc, (client) => owners.get(client) === guestId)
    },
    clientOf: (guest: Guest) => seats.get(guest)?.clientId ?? null,
    open,
    /** Closes a guest's copy; with a seat number, only if that is still the one it has. */
    close(guest: Guest, seat?: number) {
      if (seat === undefined || seats.get(guest)?.number === seat) close(guest)
    },
    /** Forgets a guest's connection, which has ended or been replaced. */
    disconnect(guest: Guest) {
      close(guest)
      voices.forget(guest.id)
    },
    /** The same for someone who does not come back; what they added stays theirs. */
    forget(guest: Guest) {
      close(guest)
      voices.forget(guest.id)
      board?.receipts.delete(guest.id)
      if (board) heldLayers(board.parts.ydoc).forget(guest.id)
    },
    receive,
    /** The time the host has left for what a guest sends, on whichever connection. */
    workOn: (guest: Guest): Allowance => spendingOf(guest).work[guest.role]
  }
}

export type HostedRoom<Guest extends RoomGuest> = ReturnType<typeof createHostedRoom<Guest>>
