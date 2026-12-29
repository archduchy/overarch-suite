import { utf8ToBytes } from '@noble/hashes/utils.js'

import { randomHex } from '@open-pencil/std/random'
import { sleep } from '@open-pencil/std/timing'

import type { PeerLink } from './connection'
import { createGuestRoom } from './guest/room'
import type {
  BoardGuest,
  BoardGuestOptions,
  BoardMembership,
  GuestBoardRoom,
  GuestEnd,
  GuestState,
  ReloadReason
} from './guest/types'
import { reachHost } from './introduction/reach'
import { openSealedChannel } from './introduction/seal'
import { HOSTING_PROTOCOL } from './link'
import { cleanPersonName } from './names'
import type { FullReason } from './size/budget'
import { HOSTING_TIMING, type HostingTiming } from './types'
import {
  createAllowance,
  GUEST_CONTROL_BYTES,
  GUEST_MESSAGE_BYTES,
  GUEST_WAITING_BYTES,
  GUEST_WORK,
  HOST_LIMITS,
  PACED_SHARE
} from './wire/limits'
import { decodeMessage, encodeControl } from './wire/messages'
import { hostControlSchema, type HostControl } from './wire/schema'
import { openLinkSession, type LinkSession } from './wire/session'

/** How long the host may take to notice that this guest has left. */
const LAST_WORDS_MS = 1000

const reportToConsole = (message: string, error: unknown) =>
  console.error(`[Hosting] ${message}:`, error)

/** What the host says of this guest, with the names as a board shows them. */
const membershipIn = ({ me }: Extract<HostControl, { type: 'me' | 'welcome' }>) => ({
  ...me,
  name: cleanPersonName(me.name),
  hostName: cleanPersonName(me.hostName)
})

/** Starts asking for the host at once; nothing outside is contacted before this call. */
export function createBoardGuest({
  invite,
  introducer,
  links,
  name,
  timing: shortened,
  report = reportToConsole
}: BoardGuestOptions): BoardGuest {
  const timing: HostingTiming = { ...HOSTING_TIMING, ...shortened }
  const changeHandlers = new Set<() => void>()
  const reloadHandlers = new Set<(reason: ReloadReason, limit?: FullReason) => void>()
  const ending = new AbortController()
  let state: GuestState = { phase: 'reaching' }
  let me: BoardMembership | null = null
  /** What brings this guest back onto the board without asking at the door again. */
  let ticket: Uint8Array | null = null
  let session: LinkSession | null = null
  let boardRoom: GuestBoardRoom | null = null
  /** What this guest added since the host said how much room there is, past the end once full. */
  let spent = 0
  let searchTimer: ReturnType<typeof setTimeout> | undefined
  /** Whether the host has answered the search under way. */
  let answered = false

  /** One for the whole visit, so that connecting anew does not refill it. */
  const work = createAllowance(GUEST_WORK.burstMs, GUEST_WORK.msPerSecond)

  const over = () => state.phase === 'over'

  function show(next: GuestState) {
    if (over()) return
    state = next
    for (const handler of Array.from(changeHandlers)) handler()
  }

  const room = createGuestRoom({
    carriesAudio: links.carriesAudio,
    onReload(reason, limit) {
      for (const handler of Array.from(reloadHandlers)) handler(reason, limit)
    },
    onUnreadable: () => leaveAs('too-large')
  })

  function finish(given: GuestEnd) {
    if (over()) return
    // For someone who is on the board already, it is not people the board has no room for.
    const reason = given === 'full' && me ? 'too-large' : given
    clearTimeout(searchTimer)
    stopFollowing()
    room.disconnect()
    session?.close()
    session = null
    ending.abort()
    introducer.close()
    show({ phase: 'over', reason, me })
  }

  /** Ends the visit from this side, telling the host. */
  function leaveAs(reason: GuestEnd) {
    if (over()) return
    const last = session
    session = null
    room.disconnect()
    if (last) void last.finish(encodeControl({ type: 'leave' }), LAST_WORDS_MS)
    finish(reason)
  }

  /** Says where the search for the host stands, as the introduction service comes and goes. */
  function followSearch() {
    // On the board, how long the host has been away counts, whatever the service does meanwhile.
    if (over() || session || answered || me) return
    clearTimeout(searchTimer)
    if (state.phase !== 'reaching' && state.phase !== 'unreachable') {
      if (state.phase === 'waiting-for-host' && introducer.connected()) return
      show({ phase: 'reaching' })
    }
    const connected = introducer.connected()
    searchTimer = setTimeout(
      () => show({ phase: connected ? 'waiting-for-host' : 'unreachable' }),
      connected ? timing.hostSilentMs : timing.unreachableMs
    )
  }

  function search() {
    answered = false
    if (!me) {
      followSearch()
      return
    }
    // The next try after one that led nowhere: the host has been away since the first.
    if (state.phase === 'on-board' && state.connection !== 'live') return
    const member = me
    show({ phase: 'on-board', me: member, connection: 'reconnecting' })
    clearTimeout(searchTimer)
    searchTimer = setTimeout(
      () => show({ phase: 'on-board', me: me ?? member, connection: 'host-offline' }),
      timing.offlineMs
    )
  }

  function hostAnswered(next: boolean) {
    answered = next
    // On the board, a try that leads nowhere is no news.
    if (me) return
    if (next) {
      clearTimeout(searchTimer)
      show({ phase: 'connecting' })
    } else followSearch()
  }

  function takeControl(next: LinkSession, control: HostControl) {
    switch (control.type) {
      case 'door':
        if (!me) show({ phase: 'at-the-door' })
        return
      case 'welcome':
        clearTimeout(searchTimer)
        me = membershipIn(control)
        ticket = control.ticket
        room.connect(next)
        show({ phase: 'on-board', me, connection: 'live' })
        return
      case 'me':
        if (!me) return
        me = membershipIn(control)
        show({ phase: 'on-board', me, connection: 'live' })
        return
      case 'board':
        if (me) room.setBoard(control.board)
        return
      case 'peers':
        room.setPeers(control.seat, control.peers)
        return
      case 'reload':
        room.reload(control.seat, control.reason)
        return
      case 'full':
        room.noteFull(control.seat, control.reason)
        return
      case 'room': {
        if (!room.isSeat(control.seat)) return
        const { left, fullness, share } = control
        spent = left > 0 ? 0 : Math.max(0, spent - (boardRoom?.left ?? 0))
        boardRoom = { left, fullness, share }
        show(state)
        return
      }
      case 'over':
        finish(control.reason)
    }
  }

  /** Talks to the host over `link` until the connection or the visit ends. */
  function visit(link: PeerLink): Promise<void> {
    return new Promise((resolve) => {
      const next = openLinkSession({
        link,
        silentMs: timing.silentMs,
        maxMessageBytes: GUEST_MESSAGE_BYTES,
        work: () => work,
        maxWaitingBytes: GUEST_WAITING_BYTES,
        outgoing: {
          bytes: createAllowance(
            HOST_LIMITS.burstBytes * PACED_SHARE,
            HOST_LIMITS.bytesPerSecond * PACED_SHARE
          ),
          messages: createAllowance(
            HOST_LIMITS.burstMessages * PACED_SHARE,
            HOST_LIMITS.messagesPerSecond * PACED_SHARE
          )
        },
        onMessage(message) {
          const received = decodeMessage(hostControlSchema, message, GUEST_CONTROL_BYTES)
          if (received?.kind === 'control') takeControl(next, received.control)
          else if (received) room.receive(received.room)
        },
        onEnd() {
          session = null
          room.disconnect()
          resolve()
        }
      })
      session = next
      next.sendAhead(
        encodeControl({
          type: 'hello',
          version: HOSTING_PROTOCOL,
          name: cleanPersonName(name),
          largeBoards: true
        })
      )
      ending.signal.addEventListener('abort', () => resolve(), { once: true })
    })
  }

  async function run() {
    const door = await openSealedChannel(invite.secret, invite.room)
    while (!over()) {
      search()
      const channel = me && ticket ? await openSealedChannel(ticket, utf8ToBytes(me.id)) : door
      const reached = await reachHost({
        channel,
        introducer,
        links,
        hostKeyHash: invite.hostKeyHash,
        onAnswered: hostAnswered,
        timing,
        signal: ending.signal
      })
      if (!reached) return
      if (reached.kind === 'link') await visit(reached.link)
      else if (reached.kind === 'refused') finish(reached.reason)
      else if (!me) finish('no-connection')
      else await sleep(timing.knockMaxMs, ending.signal).catch(() => undefined)
    }
  }

  const stopFollowing = introducer.onChange(followSearch)
  run().catch((error: unknown) => {
    if (over()) return
    report('Joining the board failed', error)
    finish('no-connection')
  })

  return {
    roomId: `joined-${randomHex()}`,
    state: () => state,
    room: () => boardRoom && { ...boardRoom, left: Math.max(0, boardRoom.left - spent) },
    roomLeft: {
      left: () => (boardRoom ? boardRoom.left - spent : null),
      spend(bytes) {
        spent += bytes
      }
    },
    onChange(handler) {
      changeHandlers.add(handler)
      return () => changeHandlers.delete(handler)
    },
    joinRoom(roomId, parts) {
      if (state.phase !== 'on-board') throw new Error('This guest is not on the board')
      return room.joinRoom(roomId, parts)
    },
    onReload(handler) {
      reloadHandlers.add(handler)
      return () => reloadHandlers.delete(handler)
    },
    leave: () => leaveAs('left')
  }
}
