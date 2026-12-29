import { TEST_FILE } from '#collab-tests/hosting/boards'
import type { ReceiptTiming } from '#collab/hosting/host/receipts'
import { createHostedRoom, type RoomGuest } from '#collab/hosting/host/room'
import { decodeMessage } from '#collab/hosting/wire/messages'
import { hostControlSchema } from '#collab/hosting/wire/schema'
import { COLLAB_ACTIONS, decodeRoomUpdate, encodeSyncReply } from '#collab/room/protocol'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'

const MOST_BYTES = 1e8
const undo: (() => void)[] = []
/** Closes the rooms a test opened. */
export function closeRooms() {
  for (const step of undo.splice(0)) step()
}

/** A host's room over a document, whose guests answer only when a test has them do so. */
export function hostByHand(ydoc: Y.Doc, receiptTiming: Partial<ReceiptTiming> = {}) {
  const refused: string[] = []
  const room = createHostedRoom({
    carriesAudio: false,
    file: TEST_FILE,
    onBoard: () => undefined,
    onSeats: () => undefined,
    onEditRefused: (_guest, why) => refused.push(why),
    onLimits: () => undefined,
    onSize: () => undefined,
    onNearFull: () => undefined,
    onTooLarge: () => undefined,
    onCannotOpen: () => undefined,
    receiptTiming
  })
  const awareness = new Awareness(ydoc)
  const joined = room.joinRoom('room', { ydoc, awareness })
  undo.push(() => {
    void joined.leave()
    awareness.destroy()
  })
  const [sendUpdate, onUpdate] = joined.makeAction(COLLAB_ACTIONS.yjsUpdate)
  onUpdate((update) => Y.applyUpdateV2(ydoc, update, 'guest'))
  ydoc.on('updateV2', (update, origin) => {
    if (origin !== 'guest') sendUpdate(update)
  })
  const [askFor, onAsked] = joined.makeAction(COLLAB_ACTIONS.syncStep1)
  const [reply] = joined.makeAction(COLLAB_ACTIONS.syncReply)
  onAsked((seen, peer) => reply(encodeSyncReply(ydoc, seen), peer))
  joined.onPeerJoin((peer) => askFor(Y.encodeStateVector(ydoc), peer))

  /** Someone on the board by hand: `take` handles one message that has come, in their order. */
  function guest(id: string, doc = new Y.Doc()) {
    const waiting: { action: string; data: Uint8Array }[] = []
    /** What is told once the link has taken a message, where it takes none for now. */
    let untaken: (() => void)[] | null = null
    const hear = (bytes: Uint8Array) => {
      const message = decodeMessage(hostControlSchema, bytes, MOST_BYTES)
      if (message?.kind === 'room') waiting.push(message.room)
    }
    const link = {
      send: () => undefined,
      waiting: () => 0,
      onDrain: () => undefined,
      onMessage: () => undefined,
      onClose: () => undefined,
      media: null,
      close: () => undefined
    }
    const session = {
      link,
      send: (message: Uint8Array, onSent?: () => void) => {
        hear(message)
        if (untaken && onSent) untaken.push(onSent)
        else onSent?.()
      },
      sendAhead: hear,
      setMaxMessageBytes: () => undefined,
      close: () => undefined,
      finish: async () => undefined
    }
    const seated: RoomGuest = {
      id,
      name: id,
      color: undefined,
      role: 'edit',
      session,
      takesLargeBoards: true
    }
    let seat = 0
    const say = (action: 'yjs-update' | 'sync-reply' | 'sync-step-1', data: Uint8Array) =>
      room.receive(seated, { seat, action: COLLAB_ACTIONS_BY[action], peer: '', data })
    const answer = (data: Uint8Array) => say('sync-reply', encodeSyncReply(doc, data))
    const questions = () =>
      waiting.filter(({ action }) => action === COLLAB_ACTIONS.syncStep1).length

    return {
      doc,
      questions,
      /** Opens the board, and asks for the document as every app does first. */
      connect({ asks = true } = {}) {
        waiting.length = 0
        room.open(seated, { seat: ++seat, board: room.board(), clientId: doc.clientID })
        if (asks) say('sync-step-1', Y.encodeStateVector(doc))
      },
      say,
      answer: () => answer(Y.encodeStateVector(ydoc)),
      drop: () => room.disconnect(seated),
      /** Has the link take nothing more, or all that waited for it. */
      slowDown: () => (untaken = []),
      catchUp() {
        const taken = untaken ?? []
        untaken = null
        for (const tell of taken) tell()
      },
      copies: () => waiting.filter(({ action }) => action === COLLAB_ACTIONS.syncReply).length,
      /** Takes in all that has come, and answers the host unless told not to. */
      take({ answers = true } = {}) {
        for (const { action, data } of waiting.splice(0)) {
          if (action === COLLAB_ACTIONS.syncStep1 && answers) answer(data)
          if (action === COLLAB_ACTIONS.yjsUpdate) Y.applyUpdateV2(doc, data)
          if (action === COLLAB_ACTIONS.syncReply) {
            const update = decodeRoomUpdate(data, { limit: MOST_BYTES, compressed: true })
            if (update) Y.applyUpdateV2(doc, update)
          }
        }
      },
      /** Changes the guest's copy, and sends that where it is connected. */
      edit(change: (doc: Y.Doc) => void, sends = true) {
        const since = Y.encodeStateVector(doc)
        doc.transact(() => change(doc))
        const update = Y.encodeStateAsUpdateV2(doc, since)
        if (sends) say('yjs-update', update)
        return update
      }
    }
  }
  return { ydoc, refused, guest }
}

const COLLAB_ACTIONS_BY = {
  'yjs-update': COLLAB_ACTIONS.yjsUpdate,
  'sync-reply': COLLAB_ACTIONS.syncReply,
  'sync-step-1': COLLAB_ACTIONS.syncStep1
} as const
