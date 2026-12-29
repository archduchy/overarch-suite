import { until, type Boards, type TestHost } from '#collab-tests/hosting/boards'
import { greetGuests } from '#collab/hosting/introduction/greeter'
import { createHostIdentity } from '#collab/hosting/introduction/identity'
import { reachHost } from '#collab/hosting/introduction/reach'
import { openSealedChannel } from '#collab/hosting/introduction/seal'
import { HOSTING_PROTOCOL, parseInviteLink, type BoardInvite } from '#collab/hosting/link'
import {
  decodeMessage,
  encodeControl,
  encodeRoomMessage,
  type RoomAction,
  type RoomMessage
} from '#collab/hosting/wire/messages'
import { hostControlSchema, type GuestControl, type HostControl } from '#collab/hosting/wire/schema'
import { openLinkSession } from '#collab/hosting/wire/session'
import { COLLAB_ACTIONS } from '#collab/room/protocol'
import { utf8ToBytes } from '@noble/hashes/utils.js'
import * as encoding from 'lib0/encoding'
import * as Y from 'yjs'

export function inviteOf(link: string): BoardInvite {
  const found = parseInviteLink(link)
  if (found.kind !== 'invite') throw new Error('Not a link')
  return found.invite
}

export const NOTHING = Y.encodeStateVector(new Y.Doc())

export const renamed = (doc: Y.Doc, name: string): Uint8Array => {
  const since = Y.encodeStateVector(doc)
  doc.getMap('meta').set('name', name)
  return Y.encodeStateAsUpdateV2(doc, since)
}
export const nameOn = (ann: TestHost) => ann.room().ydoc.getMap('meta').get('name')

export function presenceOf(entries: [client: number, clock: number, state: unknown][]): Uint8Array {
  return encoding.encode((encoder) => {
    encoding.writeVarUint(encoder, entries.length)
    for (const [client, clock, state] of entries) {
      encoding.writeVarUint(encoder, client)
      encoding.writeVarUint(encoder, clock)
      encoding.writeVarString(encoder, JSON.stringify(state))
    }
  })
}

/** Someone who answers at a link they hold, with a key of their own; returns who believed it. */
export async function impostor(
  boards: Boards,
  undo: (() => void)[],
  link: string,
  says: 'here' | 'ended'
) {
  const invite = inviteOf(link)
  const introducer = boards.service.connect()
  const believers: unknown[] = []
  const greeter = greetGuests({
    channel: await openSealedChannel(invite.secret, invite.room),
    introducer,
    identity: await createHostIdentity(),
    links: boards.network.device(),
    welcome: () => says,
    connecting: new Set(),
    onLink: (found) => believers.push(found),
    timing: boards.timing,
    report: () => undefined
  })
  undo.push(() => {
    greeter.close()
    introducer.close()
  })
  return believers
}

/** Those who speak to a host by hand, on whichever `boards` are open. */
export function intruders(current: () => Boards, undo: (() => void)[]) {
  /** Someone who holds the link and speaks to the host without the app and its rules. */
  async function intruder(link: string, ticket?: { id: string; secret: Uint8Array }) {
    const invite = inviteOf(link)
    const introducer = current().service.connect()
    const giveUp = new AbortController()
    undo.push(() => {
      giveUp.abort()
      introducer.close()
    })
    const reached = await reachHost({
      channel: ticket
        ? await openSealedChannel(ticket.secret, utf8ToBytes(ticket.id))
        : await openSealedChannel(invite.secret, invite.room),
      introducer,
      links: current().network.device(),
      hostKeyHash: invite.hostKeyHash,
      onAnswered: () => undefined,
      timing: current().timing,
      signal: giveUp.signal
    })
    if (reached?.kind !== 'link') throw new Error(`Not reached: ${reached?.kind}`)
    const controls: HostControl[] = []
    const rooms: RoomMessage[] = []
    const status = { ended: false }
    const session = openLinkSession({
      link: reached.link,
      silentMs: current().timing.silentMs,
      maxMessageBytes: 1e9,
      onMessage(message) {
        const received = decodeMessage(hostControlSchema, message, 1e9)
        if (received?.kind === 'control') controls.push(received.control)
        else if (received) rooms.push(received.room)
      },
      onEnd: () => {
        status.ended = true
      }
    })
    undo.push(() => session.close())
    const say = (control: GuestControl) => session.sendAhead(encodeControl(control))
    const last = <T extends HostControl['type']>(type: T) =>
      controls.findLast((one): one is Extract<HostControl, { type: T }> => one.type === type)
    const doc = new Y.Doc()
    let seat = 0
    return {
      session,
      controls,
      rooms,
      status,
      doc,
      last,
      say,
      send: (action: RoomAction, data: Uint8Array, peer = '') =>
        session.send(encodeRoomMessage({ seat, action, peer, data })),
      hello: (name = 'Mallory') => say({ type: 'hello', version: HOSTING_PROTOCOL, name }),
      async openBoard(clientId = doc.clientID) {
        await until(() => (last('board')?.board ?? 0) > 0, 'the board')
        say({ type: 'open', seat: ++seat, board: last('board')?.board ?? 0, clientId })
        return seat
      }
    }
  }

  /** An intruder who was let in and has a copy of the document. */
  async function insider(ann: TestHost) {
    const mallory = await intruder(ann.link())
    mallory.hello()
    await mallory.openBoard()
    mallory.send(COLLAB_ACTIONS.syncStep1, NOTHING)
    await until(
      () => mallory.rooms.some((message) => message.action === COLLAB_ACTIONS.syncReply),
      'the document'
    )
    Y.applyUpdateV2(mallory.doc, Y.encodeStateAsUpdateV2(ann.room().ydoc))
    return mallory
  }

  /** Another connection with the ticket of `mallory`, which has said nothing yet. */
  async function another(ann: TestHost, mallory: Awaited<ReturnType<typeof intruder>>) {
    const welcome = mallory.last('welcome')
    if (!welcome) throw new Error('Not on the board')
    return intruder(ann.link(), { id: welcome.me.id, secret: welcome.ticket })
  }

  return { intruder, insider, another }
}
export type Intruder = Awaited<ReturnType<ReturnType<typeof intruders>['intruder']>>
