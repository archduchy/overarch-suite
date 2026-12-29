import { utf8ToBytes } from '@noble/hashes/utils.js'
import { minBy } from 'es-toolkit'

import type { Color } from '@open-pencil/scene-graph/primitives'
import { randomHex } from '@open-pencil/std/random'

import type { PeerLink } from './connection'
import type { Connection, Member, Visitor } from './host/people'
import { createHostedRoom } from './host/room'
import type {
  BoardHost,
  BoardHostEvent,
  BoardHostOptions,
  BoardHostState,
  BoardPerson,
  BoardSize,
  WaitingPerson
} from './host/types'
import { greetGuests } from './introduction/greeter'
import { createHostIdentity } from './introduction/identity'
import type { Refusal } from './introduction/messages'
import { openSealedChannel } from './introduction/seal'
import { formatInviteLink, HOSTING_PROTOCOL, INVITE_ROOM_BYTES, INVITE_SECRET_BYTES } from './link'
import { cleanPersonName, uniquePersonName } from './names'
import { NEARLY_FULL } from './size/near'
import { HOSTING_TIMING, MAX_BOARD_GUESTS, type BoardRole, type HostingTiming } from './types'
import { createAllowance, HOST_LIMITS } from './wire/limits'
import { decodeMessage, encodeControl } from './wire/messages'
import { createPool } from './wire/pool'
import { guestControlSchema, type GuestControl, type HostControl } from './wire/schema'
import { openLinkSession, type LinkSession } from './wire/session'

/** How long someone told that it is over may take to hang up. */
const LAST_WORDS_MS = 1000
/** Links and tickets that no longer work but are still answered, so people learn why. */
const MAX_RETIRED = 64

const randomBytes = (length: number): Uint8Array<ArrayBuffer> =>
  crypto.getRandomValues(new Uint8Array(length))
const reportToConsole = (message: string, error: unknown) =>
  console.error(`[Hosting] ${message}:`, error)

/** Makes the board's keys and link and starts listening; contacts nothing before this call. */
export async function createBoardHost({
  introducer,
  links,
  name,
  file,
  door = true,
  defaultRole = 'edit',
  guestsMayKeepCopy = true,
  guestColors = [],
  sizeLimits,
  timing: shortened,
  report = reportToConsole
}: BoardHostOptions): Promise<BoardHost> {
  const timing: HostingTiming = { ...HOSTING_TIMING, ...shortened }
  const identity = await createHostIdentity()
  const settings = { hostName: cleanPersonName(name), door, defaultRole, guestsMayKeepCopy }
  const members = new Map<string, Member>()
  const waiting = new Map<string, Visitor>()
  /** Connected, but neither let in nor waiting yet, with the member whose ticket each came by. */
  const arriving = new Map<LinkSession, Member | null>()
  const connecting = new Set<object>()
  /** What all connections hold together of what guests sent, and of what is on its way to them. */
  const arrivingBytes = createPool(HOST_LIMITS.allWaitingBytes)
  const leavingBytes = createPool(HOST_LIMITS.allQueuedBytes)
  /** Stops the answering of old links and tickets, oldest first. */
  const retired: (() => void)[] = []
  const changeHandlers = new Set<() => void>()
  const eventHandlers = new Set<(event: BoardHostEvent) => void>()
  let invitation: { link: string; retire: () => void } = { link: '', retire: () => undefined }
  let phase: BoardHostState['phase'] = 'starting'
  let unreachableTimer: ReturnType<typeof setTimeout> | undefined
  let state: BoardHostState | null = null

  const stopped = () => phase === 'stopped'

  function changed() {
    state = null
    for (const handler of Array.from(changeHandlers)) handler()
  }

  function emit(event: BoardHostEvent) {
    for (const handler of Array.from(eventHandlers)) handler(event)
  }

  const personOf = (member: Member): BoardPerson => ({
    id: member.id,
    name: member.name,
    role: member.role,
    presence: member.session ? 'here' : 'away',
    clientId: room.clientOf(member),
    share: room.shareOf(member)
  })
  const listed = () => Array.from(members.values()).filter((member) => member.listed)

  const say = (session: LinkSession | null, control: HostControl) =>
    session?.sendAhead(encodeControl(control))
  const sayOver = (session: LinkSession, reason: Refusal | 'declined') =>
    session.finish(encodeControl({ type: 'over', reason }), LAST_WORDS_MS)
  const membershipOf = (member: Member) => ({
    id: member.id,
    name: member.name,
    role: member.role,
    mayKeepCopy: settings.guestsMayKeepCopy,
    hostName: settings.hostName,
    color: member.color
  })
  function tellAll() {
    for (const member of members.values()) {
      say(member.session, { type: 'me', me: membershipOf(member) })
    }
  }

  const room = createHostedRoom<Member>({
    carriesAudio: links.carriesAudio,
    file,
    onBoard() {
      const board = room.board()
      for (const member of members.values()) say(member.session, { type: 'board', board })
    },
    onSeats: changed,
    onEditRefused(member, why) {
      report('An edit was refused', new Error(why))
      emit({ kind: 'edit-refused', person: personOf(member) })
    },
    onLimits: drop,
    sizeLimits,
    onSize: changed,
    onNearFull: (member, isFull) =>
      emit({ kind: 'near-full', person: member && personOf(member), isFull }),
    onTooLarge: (member, reason) => emit({ kind: 'too-large', person: personOf(member), reason }),
    onCannotOpen(member) {
      const person = personOf(member)
      const why = member.takesLargeBoards ? 'too-large' : 'old-version'
      expel(member, member.takesLargeBoards ? 'full' : 'version')
      changed()
      emit({ kind: 'cannot-open', person, why })
    }
  })

  function sizeNow(): BoardSize {
    const fullness = room.fullness()
    const level = fullness >= NEARLY_FULL.from ? 'near' : 'ok'
    return { fullness, level: fullness >= 1 ? 'full' : level }
  }

  function retire(stopAnswering: () => void) {
    retired.push(stopAnswering)
    if (retired.length > MAX_RETIRED) retired.shift()?.()
  }

  /**
   * Ends someone's membership for good: the ticket is dead, and every connection made with it is
   * handed back, as one that has not said hello yet would otherwise bring them in again.
   */
  function endMembership(member: Member, refusal: Refusal): LinkSession[] {
    members.delete(member.id)
    clearTimeout(member.awayTimer)
    member.refusal = refusal
    const sessions = member.session ? [member.session] : []
    for (const [session, returning] of arriving) if (returning === member) sessions.push(session)
    for (const session of sessions) arriving.delete(session)
    room.forget(member)
    member.session = null
    return sessions
  }

  /** Takes a member off the board, who is told why now or on coming back. */
  function expel(member: Member, refusal: Refusal) {
    if (!members.has(member.id)) return
    retire(member.stopAnswering)
    for (const session of endMembership(member, refusal)) void sayOver(session, refusal)
  }

  function drop(member: Member) {
    if (!members.has(member.id)) return
    const person = personOf(member)
    expel(member, 'limits')
    changed()
    emit({ kind: 'dropped', person })
  }

  /** Keeps a member's place for a while after their connection went down. */
  function connectionLost(member: Member) {
    room.disconnect(member)
    member.session = null
    clearTimeout(member.awayTimer)
    member.awayTimer = setTimeout(() => {
      if (!members.has(member.id) || member.session) return
      const person = personOf(member)
      member.listed = false
      const away = Array.from(members.values()).filter((one) => !one.listed && !one.session)
      if (away.length > HOST_LIMITS.longAway) expel(away[0], 'replaced')
      changed()
      emit({ kind: 'left', person })
    }, timing.awayMs)
    changed()
  }

  function leave(member: Member) {
    if (!members.has(member.id)) return
    const person = personOf(member)
    member.stopAnswering()
    for (const session of endMembership(member, 'removed')) session.close()
    changed()
    if (member.listed) emit({ kind: 'left', person })
  }

  /** The first color fewest people on the board have, so none is shared while another is free. */
  function freeColor(): Color | undefined {
    const uses = (color: Color) => listed().filter((member) => member.color === color).length
    return minBy([...guestColors], uses)
  }

  /** Gives a member the connection it came on, in place of any earlier one. */
  function seat(member: Member, { session, takesLargeBoards }: Connection) {
    member.takesLargeBoards = takesLargeBoards
    clearTimeout(member.awayTimer)
    const earlier = member.session
    if (earlier) {
      room.disconnect(member)
      earlier.close()
    }
    member.session = session
    const returns = member.listed
    // Someone away too long gave their color up with their place.
    if (!returns) member.color = freeColor()
    session.setMaxMessageBytes(HOST_LIMITS.messageBytes)
    say(session, { type: 'welcome', me: membershipOf(member), ticket: member.ticket })
    say(session, { type: 'board', board: room.board() })
    member.listed = true
    changed()
    if (!returns) emit({ kind: 'joined', person: personOf(member) })
  }

  /**
   * The names nobody new may go by. A comment belongs to the name that signed it, so the authors in
   * the document keep theirs, whether or not they are here.
   */
  const namesTaken = () => [
    settings.hostName,
    ...Array.from(members.values(), (member) => member.name),
    ...room.authors()
  ]

  /** Lets someone in for the first time. */
  async function letIn(connection: Connection, asked: string, role: BoardRole) {
    const { session } = connection
    const id = randomHex()
    const ticket = randomBytes(INVITE_SECRET_BYTES)
    const channel = await openSealedChannel(ticket, utf8ToBytes(id))
    if (connection.gone) return
    if (stopped()) {
      session.close()
      return
    }
    if (listed().length >= MAX_BOARD_GUESTS) {
      void sayOver(session, 'full')
      return
    }
    const member: Member = {
      id,
      name: uniquePersonName(asked, namesTaken()),
      role,
      color: undefined,
      session: null,
      takesLargeBoards: connection.takesLargeBoards,
      ticket,
      listed: false,
      refusal: null,
      stopAnswering: () => undefined,
      awayTimer: undefined
    }
    const greeter = greetGuests({
      channel,
      introducer,
      identity,
      links,
      connecting,
      timing,
      report,
      welcome: () => member.refusal ?? roomFor(member),
      onLink: (link) => receive(link, () => member.refusal ?? roomFor(member), member)
    })
    member.stopAnswering = greeter.close
    members.set(id, member)
    connection.member = member
    seat(member, connection)
  }

  function roomFor(member: Member): 'here' | Refusal {
    return member.listed || listed().length < MAX_BOARD_GUESTS ? 'here' : 'full'
  }

  /** Someone new said hello: they wait at the door, or come in when it is off. */
  function meet(connection: Connection, asked: string) {
    const { session } = connection
    if (!settings.door) {
      connection.stage = 'in'
      void letIn(connection, asked, settings.defaultRole).catch((error: unknown) => {
        report('Letting a guest in failed', error)
        session.close()
      })
      return
    }
    if (waiting.size >= HOST_LIMITS.waiting) {
      void sayOver(session, 'full')
      return
    }
    const names = Array.from(waiting.values(), (one) => one.name)
    const visitor: Visitor = {
      id: randomHex(),
      name: uniquePersonName(asked, [...namesTaken(), ...names]),
      since: Date.now(),
      connection,
      timer: setTimeout(() => decline(visitor.id), timing.doorMs)
    }
    connection.stage = 'door'
    connection.visitor = visitor
    waiting.set(visitor.id, visitor)
    say(session, { type: 'door' })
    changed()
    emit({ kind: 'at-the-door', person: waitingPersonOf(visitor) })
  }

  function takeVisitor(id: string): Visitor | undefined {
    const visitor = waiting.get(id)
    if (!visitor) return undefined
    waiting.delete(id)
    clearTimeout(visitor.timer)
    changed()
    return visitor
  }

  function decline(id: string) {
    const visitor = takeVisitor(id)
    if (visitor) void sayOver(visitor.connection.session, 'declined')
  }

  function takeControl(connection: Connection, control: GuestControl) {
    const { member } = connection
    // A member on a newer connection has nothing more to say on this one.
    if (!member || member.session !== connection.session) return
    if (control.type === 'open') room.open(member, control)
    else if (control.type === 'close') room.close(member, control.seat)
    else if (control.type === 'leave') leave(member)
  }

  /** Takes a connection a guest made; `returning` is set when it came with a member's ticket. */
  function receive(link: PeerLink, welcome: () => 'here' | Refusal, returning: Member | null) {
    const helloTimer = setTimeout(() => session.close(), timing.connectMs)
    const session = openLinkSession({
      link,
      silentMs: timing.silentMs,
      maxMessageBytes: HOST_LIMITS.doorMessageBytes,
      maxQueuedBytes: HOST_LIMITS.queuedBytes,
      incoming: {
        bytes: createAllowance(HOST_LIMITS.burstBytes, HOST_LIMITS.bytesPerSecond),
        messages: createAllowance(HOST_LIMITS.burstMessages, HOST_LIMITS.messagesPerSecond)
      },
      work: () => (connection.member ? room.workOn(connection.member) : null),
      maxWaitingBytes: HOST_LIMITS.waitingBytes,
      arriving: arrivingBytes,
      leaving: leavingBytes,
      onMessage(message) {
        const received = decodeMessage(guestControlSchema, message, HOST_LIMITS.doorMessageBytes)
        if (!received) return
        if (received.kind === 'room') {
          const { member } = connection
          if (member?.session === session) room.receive(member, received.room)
          return
        }
        const { control } = received
        if (connection.stage !== 'hello') {
          takeControl(connection, control)
          return
        }
        if (control.type !== 'hello') return
        clearTimeout(helloTimer)
        arriving.delete(session)
        connection.takesLargeBoards = control.largeBoards === true
        const stand = control.version === HOSTING_PROTOCOL ? welcome() : 'version'
        if (stand !== 'here') void sayOver(session, stand)
        else if (returning && !members.has(returning.id)) session.close()
        else if (returning) {
          connection.stage = 'in'
          connection.member = returning
          seat(returning, connection)
        } else meet(connection, control.name)
      },
      onEnd(end) {
        clearTimeout(helloTimer)
        arriving.delete(session)
        connection.gone = true
        if (connection.visitor) takeVisitor(connection.visitor.id)
        const { member } = connection
        if (member?.session !== session) return
        if (end === 'limits') drop(member)
        else connectionLost(member)
      }
    })
    const connection: Connection = {
      session,
      stage: 'hello',
      member: null,
      visitor: null,
      takesLargeBoards: false,
      gone: false
    }
    arriving.set(session, returning)
  }

  /** Makes a new link, answered from the moment this settles; the one before stops working. */
  async function invite(): Promise<string> {
    const [board, secret] = [randomBytes(INVITE_ROOM_BYTES), randomBytes(INVITE_SECRET_BYTES)]
    const channel = await openSealedChannel(secret, board)
    if (stopped()) return ''
    const retiring = { done: false }
    const welcome = () => {
      if (retiring.done) return 'replaced'
      return listed().length < MAX_BOARD_GUESTS && waiting.size < HOST_LIMITS.waiting
        ? 'here'
        : 'full'
    }
    const greeter = greetGuests({
      channel,
      introducer,
      identity,
      links,
      connecting,
      timing,
      report,
      welcome,
      onLink: (link) => receive(link, welcome, null)
    })
    invitation.retire()
    invitation = {
      link: formatInviteLink({ room: board, secret, hostKeyHash: identity.keyHash }),
      retire() {
        if (retiring.done) return
        retiring.done = true
        retire(greeter.close)
      }
    }
    changed()
    return invitation.link
  }

  function followService() {
    clearTimeout(unreachableTimer)
    if (stopped()) return
    if (introducer.connected()) {
      phase = 'open'
      changed()
      return
    }
    unreachableTimer = setTimeout(() => {
      phase = 'unreachable'
      changed()
    }, timing.unreachableMs)
  }

  const stopFollowing = introducer.onChange(followService)
  await invite()
  followService()

  return {
    roomId: `hosted-${randomHex()}`,
    state() {
      state ??= {
        phase,
        link: stopped() ? '' : invitation.link,
        door: settings.door,
        defaultRole: settings.defaultRole,
        guestsMayKeepCopy: settings.guestsMayKeepCopy,
        people: listed().map(personOf),
        waiting: Array.from(waiting.values(), waitingPersonOf),
        size: sizeNow()
      }
      return state
    },
    onChange(handler) {
      changeHandlers.add(handler)
      return () => changeHandlers.delete(handler)
    },
    onEvent(handler) {
      eventHandlers.add(handler)
      return () => eventHandlers.delete(handler)
    },
    joinRoom(roomId, parts) {
      if (stopped()) throw new Error('This board is not hosted any more')
      return room.joinRoom(roomId, parts)
    },
    setDoor(on) {
      settings.door = on
      changed()
    },
    setDefaultRole(role) {
      settings.defaultRole = role
      changed()
    },
    setGuestsMayKeepCopy(allowed) {
      settings.guestsMayKeepCopy = allowed
      tellAll()
      changed()
    },
    setRole(personId, role) {
      const member = members.get(personId)
      if (!member || member.role === role) return
      member.role = role
      say(member.session, { type: 'me', me: membershipOf(member) })
      changed()
    },
    admit(waitingId, role = settings.defaultRole) {
      const visitor = takeVisitor(waitingId)
      if (!visitor) return
      const { connection } = visitor
      connection.stage = 'in'
      connection.visitor = null
      void letIn(connection, visitor.name, role).catch((error: unknown) => {
        report('Letting a guest in failed', error)
        connection.session.close()
      })
    },
    decline,
    layersAddedBy: (personId) => room.layersAddedBy(personId),
    async remove(personId) {
      const member = members.get(personId)
      if (!member || stopped()) return
      expel(member, 'removed')
      // The link stops at once, as a second connection could use it before the new one is made.
      invitation.retire()
      changed()
      await invite()
    },
    replaceLink: invite,
    setName(next) {
      settings.hostName = cleanPersonName(next)
      tellAll()
    },
    async stop() {
      if (stopped()) return
      phase = 'stopped'
      clearTimeout(unreachableTimer)
      stopFollowing()
      const sessions = new Set(arriving.keys())
      for (const visitor of waiting.values()) {
        clearTimeout(visitor.timer)
        sessions.add(visitor.connection.session)
      }
      for (const member of members.values()) {
        clearTimeout(member.awayTimer)
        member.stopAnswering()
        if (member.session) sessions.add(member.session)
        room.disconnect(member)
        member.session = null
      }
      invitation.retire()
      for (const stopAnswering of retired.splice(0)) stopAnswering()
      waiting.clear()
      members.clear()
      arriving.clear()
      introducer.close()
      changed()
      await Promise.all(Array.from(sessions, (session) => sayOver(session, 'ended')))
    }
  }
}

const waitingPersonOf = ({ id, name, since }: Visitor): WaitingPerson => ({ id, name, since })
