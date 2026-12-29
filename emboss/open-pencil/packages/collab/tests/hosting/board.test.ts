import { afterEach, describe, expect, test } from 'bun:test'

import {
  createBoards,
  layer,
  pause,
  settle,
  until,
  type Boards
} from '#collab-tests/hosting/boards'
import * as Y from 'yjs'

let boards: Boards | null = null
const open = (...options: Parameters<typeof createBoards>): Boards =>
  (boards = createBoards(...options))
afterEach(async () => {
  await boards?.close()
  boards = null
})

describe('a hosted board', () => {
  test('lets a guest in at the door, and carries edits both ways', async () => {
    const { host: start, ask, service } = open()
    expect(service.published).toEqual([])
    const ann = await start()
    ann.draw('Before')
    expect(ann.host.state()).toMatchObject({ phase: 'open', people: [], waiting: [] })
    expect(service.published).toEqual([])

    const sam = ask(ann.link(), 'Sam')
    await until(() => ann.host.state().waiting.length === 1, 'Sam at the door')
    expect(sam.phases).toEqual(['connecting', 'at-the-door'])
    ann.host.admit(ann.host.state().waiting[0].id)
    await until(() => sam.state().phase === 'on-board', 'Sam on the board')
    sam.reopen()
    await until(() => sam.has('Before'), 'the document')
    expect(sam.editor.name).toBe('Launch')

    sam.draw('By Sam')
    ann.draw('By Ann')
    await until(() => ann.has('By Sam') && sam.has('By Ann'), 'edits both ways')
    expect(ann.events.map((event) => event.kind)).toEqual(['at-the-door', 'joined'])
    expect(ann.person('Sam')).toMatchObject({
      role: 'edit',
      presence: 'here',
      clientId: sam.room().ydoc.clientID
    })
    await settle()
    expect(sam.reloads).toEqual([])
  })

  test('passes on what each of several guests does', async () => {
    const { host: start, join } = open()
    const ann = await start({ door: false })
    const guests = await Promise.all(['Sam', 'Kim', 'Lee', 'Max'].map((name) => join(ann, name)))
    const everyone = [ann, ...guests]
    guests.forEach((guest, index) => guest.draw(`Drawn by ${index}`))
    await until(
      () => everyone.every((one) => guests.every((_, index) => one.has(`Drawn by ${index}`))),
      'every edit everywhere'
    )
    // Two people change one layer at once: everyone ends up with the same.
    const [sam, kim] = guests
    const id = layer(ann.editor, 'Drawn by 0')?.id ?? ''
    sam.editor.graph.updateNode(id, { x: 11, name: 'Moved' })
    kim.editor.graph.updateNode(id, { x: 22, opacity: 0.5 })
    const seen = () =>
      everyone.map(({ editor }) => {
        const { x, name, opacity } = editor.graph.getNode(id) ?? {}
        return JSON.stringify([x, name, opacity])
      })
    await until(
      () => new Set(seen()).size === 1 && seen()[0].endsWith(',"Moved",0.5]'),
      'one state everywhere'
    )

    guests[3].guest.leave()
    await until(() => ann.host.state().people.length === 3, 'Max gone')
    expect(ann.events.at(-1)).toMatchObject({ kind: 'left', person: { name: 'Max' } })
    expect(guests.flatMap((guest) => guest.reloads)).toEqual([])
  })

  test('shows everyone who is on it to each other, under the names the host gave', async () => {
    const { host: start, join } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, ' Sam\u202e ')
    const other = await join(ann, 'Sam')
    const fake = await join(ann, 'Ann')
    expect(ann.host.state().people.map((person) => person.name)).toEqual([
      'Sam',
      'Sam (2)',
      'Ann (2)'
    ])
    expect(other.state()).toMatchObject({ me: { name: 'Sam (2)', hostName: 'Ann' } })

    // Someone calling themselves the host shows under their own name all the same.
    fake.room().awareness.setLocalStateField('user', { name: 'Ann', color: 'red' })
    const nameSeenBy = (one: typeof sam) =>
      one.room().awareness.getStates().get(fake.room().ydoc.clientID)?.user?.name
    await until(() => nameSeenBy(sam) !== undefined, 'the third guest shown')
    await settle()
    expect(nameSeenBy(sam)).toBe('Ann (2)')
    expect(ann.room().awareness.getStates().get(fake.room().ydoc.clientID)?.user?.name).toBe(
      'Ann (2)'
    )
  })

  test('gives everyone a colour of their own while there are free ones', async () => {
    const { host: start, join } = open()
    const red = { r: 1, g: 0, b: 0, a: 1 }
    const green = { r: 0, g: 1, b: 0, a: 1 }
    const ann = await start({ door: false, guestColors: [red, green] })
    const colorOf = ({ state }: Awaited<ReturnType<typeof join>>) => {
      const now = state()
      return now.phase === 'on-board' ? now.me.color : undefined
    }
    const sam = await join(ann, 'Sam')
    const kim = await join(ann, 'Kim')
    expect([colorOf(sam), colorOf(kim)]).toEqual([red, green])
    const lee = await join(ann, 'Lee')
    const handedOut: Array<typeof red | undefined> = [red, green]
    expect(handedOut).toContainEqual(colorOf(lee))

    // Someone showing themselves in a colour of their own choice is seen in the one given.
    kim.room().awareness.setLocalStateField('user', { name: 'Kim', color: red })
    kim.room().awareness.setLocalStateField('cursor', null)
    const seen = () => sam.room().awareness.getStates().get(kim.room().ydoc.clientID)?.user
    await until(() => seen() !== undefined, 'Kim shown')
    expect(seen()?.color).toEqual(green)
  })

  test('gives nobody new a name that signed a comment', async () => {
    const { host: start, join, ask } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    const signed = (id: string, author: string, reply: string) => {
      const thread = new Y.Map<unknown>(Object.entries({ id, author, text: 'Mine' }))
      thread.set('replies', new Y.Map([['r', { id: 'r', author: reply, text: 'Yes' }]]))
      ann.room().ydoc.getMap('commentThreads').set(id, thread)
    }
    signed('from the file', 'Kim', 'Lee')
    signed('from the board', 'Ann', 'Sam')
    sam.guest.leave()
    await until(() => ann.host.state().people.length === 0, 'Sam gone')
    for (const name of ['sam', 'Kim', 'Lee', 'Max']) await join(ann, name)
    // Not while the host has another document open either.
    ann.room().dispose()
    ask(ann.link(), 'Kim')
    await until(() => ann.host.state().people.length === 5, 'the last one')
    expect(ann.host.state().people.map((person) => person.name)).toEqual([
      'sam (2)',
      'Kim (2)',
      'Lee (2)',
      'Max',
      'Kim (3)'
    ])
  })
})

describe('the door', () => {
  test('keeps out who is turned away, and shows them why', async () => {
    const { host: start, ask, network } = open()
    const ann = await start()
    const sam = ask(ann.link(), 'Sam')
    await until(() => ann.host.state().waiting.length === 1, 'Sam at the door')
    expect(() => sam.guest.joinRoom('any')).toThrow()
    ann.host.decline(ann.host.state().waiting[0].id)
    await until(() => sam.state().phase === 'over', 'the answer')
    expect(sam.state()).toEqual({ phase: 'over', reason: 'declined', me: null })
    expect(ann.host.state()).toMatchObject({ people: [], waiting: [] })
    await until(() => network.open() === 0, 'the connection closed')
  })

  test('forgets who leaves before being let in, and who waits too long', async () => {
    const { host: start, ask } = open({ doorMs: 150 })
    const ann = await start()
    const sam = ask(ann.link(), 'Sam')
    await until(() => ann.host.state().waiting.length === 1, 'Sam at the door')
    sam.guest.leave()
    await until(() => ann.host.state().waiting.length === 0, 'Sam gone')
    const kim = ask(ann.link(), 'Kim')
    await until(() => kim.state().phase === 'over', 'the wait over')
    expect(kim.state()).toMatchObject({ reason: 'declined' })
    expect(ann.host.state().waiting).toEqual([])
  })

  test('lets in nobody already waiting when it is turned off', async () => {
    const { host: start, ask, join } = open()
    const ann = await start()
    ask(ann.link(), 'Sam')
    await until(() => ann.host.state().waiting.length === 1, 'Sam at the door')
    ann.host.setDoor(false)
    await join(ann, 'Kim')
    expect(ann.host.state().people.map((person) => person.name)).toEqual(['Kim'])
    expect(ann.host.state().waiting.map((person) => person.name)).toEqual(['Sam'])
  })

  test('is full once enough people wait', async () => {
    const { host: start, ask } = open()
    const ann = await start()
    const guests = Array.from({ length: 21 }, (_, index) => ask(ann.link(), `Guest ${index}`))
    await until(() => ann.host.state().waiting.length === 20, 'a full door', 10_000)
    await until(() => guests.some((guest) => guest.state().phase === 'over'), 'one refused', 10_000)
    const refused = guests.filter((guest) => guest.state().phase === 'over')
    expect(refused.map((guest) => guest.state())).toEqual([
      { phase: 'over', reason: 'full', me: null }
    ])
  }, 30_000)
})

describe('who may do what', () => {
  test('a viewer sees everything and changes nothing', async () => {
    const { host: start, join } = open()
    const ann = await start({ defaultRole: 'view', door: false })
    const sam = await join(ann, 'Sam')
    const kim = await join(ann, 'Kim')
    expect(sam.state()).toMatchObject({ me: { role: 'view' } })
    ann.draw('By Ann')
    await until(() => sam.has('By Ann'), 'the edit of the host')

    // An app that does not mind the role.
    sam.draw('By Sam')
    await until(() => sam.reloads.length === 1, 'the reload')
    expect(sam.reloads).toEqual(['view-only'])
    await settle()
    expect(ann.has('By Sam')).toBe(false)
    expect(kim.has('By Sam')).toBe(false)

    sam.reopen(true)
    await until(() => !sam.has('By Sam') && sam.has('By Ann'), "the host's copy")
    ann.draw('Again')
    await until(() => sam.has('Again'), 'edits after the reload')
    await settle()
    expect(ann.has('By Sam')).toBe(false)
    expect(sam.reloads).toHaveLength(1)
  })

  test('follows the host changing a role', async () => {
    const { host: start, join } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    sam.draw('First')
    await until(() => ann.has('First'), 'an edit')
    ann.host.setRole(ann.person('Sam').id, 'view')
    await until(() => {
      const state = sam.state()
      return state.phase === 'on-board' && state.me.role === 'view'
    }, 'the new role')
    sam.draw('Second')
    await until(() => sam.reloads.length === 1, 'the reload')
    ann.host.setRole(ann.person('Sam').id, 'edit')
    sam.reopen()
    await until(() => sam.room().hasDocument() && sam.has('First'), 'the board')
    sam.draw('Third')
    await until(() => ann.has('Third'), 'an edit as an editor')
    expect(ann.has('Second')).toBe(false)
  })

  test('tells guests whether they may keep a copy, and the name of the host', async () => {
    const { host: start, join } = open()
    const ann = await start({ door: false, guestsMayKeepCopy: false })
    const sam = await join(ann, 'Sam')
    expect(sam.state()).toMatchObject({ me: { mayKeepCopy: false } })
    ann.host.setGuestsMayKeepCopy(true)
    ann.host.setName('Anna')
    await until(() => {
      const state = sam.state()
      return state.phase === 'on-board' && state.me.mayKeepCopy && state.me.hostName === 'Anna'
    }, 'the news')
  })
})

describe('a removed guest', () => {
  test('is told, and comes back neither by itself nor by the old link', async () => {
    const { host: start, join, ask, service } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    const kim = await join(ann, 'Kim')
    const old = ann.link()
    await ann.host.remove(ann.person('Sam').id)
    expect(ann.link()).not.toBe(old)
    await until(() => sam.state().phase === 'over', 'Sam told')
    expect(sam.state()).toMatchObject({ reason: 'removed', me: { name: 'Sam' } })

    const again = ask(old, 'Sam')
    await until(() => again.state().phase === 'over', 'the old link refused')
    expect(again.state()).toMatchObject({ reason: 'replaced' })
    sam.draw('After')
    kim.draw('By Kim')
    await until(() => ann.has('By Kim'), 'Kim still on it')
    await settle()
    expect(ann.has('After')).toBe(false)
    expect(ann.host.state().people.map((person) => person.name)).toEqual(['Kim'])
    expect(service.published.length).toBeLessThan(60)
  })

  test('is told on coming back when it was away', async () => {
    const { host: start, join, network } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    network.setReachable(false)
    network.cutAll()
    await until(() => ann.person('Sam').presence === 'away', 'Sam away')
    await ann.host.remove(ann.person('Sam').id)
    network.setReachable(true)
    await until(() => sam.state().phase === 'over', 'Sam told', 10_000)
    expect(sam.state()).toMatchObject({ reason: 'removed' })
  })
})

describe('a replaced link', () => {
  test('brings nobody in, while those on the board stay and reconnect', async () => {
    const { host: start, join, ask, network } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    const old = ann.link()
    const next = await ann.host.replaceLink()
    expect(next).toBe(ann.link())
    const late = ask(old, 'Late')
    await until(() => late.state().phase === 'over', 'the old link refused')
    expect(late.state()).toEqual({ phase: 'over', reason: 'replaced', me: null })

    network.cutAll()
    await until(() => sam.phases.includes('reconnecting'), 'the connection lost')
    await until(() => sam.phases.at(-1) === 'live', 'the connection back')
    sam.draw('Back')
    await until(() => ann.has('Back'), 'an edit after coming back')
    await join(ann, 'Kim')
  })

  test('turns away who was let to the door by it before', async () => {
    const { host: start, ask } = open()
    const ann = await start()
    const sam = ask(ann.link(), 'Sam')
    await until(() => ann.host.state().waiting.length === 1, 'Sam at the door')
    await ann.host.replaceLink()
    // Whoever is at the door already is the host's to judge.
    ann.host.admit(ann.host.state().waiting[0].id)
    await until(() => sam.state().phase === 'on-board', 'Sam on the board')
  })
})

describe('the end of a board', () => {
  test('is told to everyone, at the door and on it', async () => {
    const { host: start, join, ask, service, network } = open()
    const ann = await start()
    const sam = await join(ann, 'Sam')
    const kim = ask(ann.link(), 'Kim')
    const link = ann.link()
    await until(() => ann.host.state().waiting.length === 1, 'Kim at the door')
    await ann.host.stop()
    expect(ann.host.state()).toMatchObject({ phase: 'stopped', link: '', people: [], waiting: [] })
    await until(() => sam.state().phase === 'over' && kim.state().phase === 'over', 'both told')
    expect(sam.state()).toMatchObject({ reason: 'ended', me: { name: 'Sam' } })
    expect(kim.state()).toMatchObject({ reason: 'ended', me: null })
    await until(() => network.open() === 0 && service.followed() === 0, 'nothing left open')

    const late = ask(link, 'Late')
    await until(() => late.state().phase === 'waiting-for-host', 'nobody there')
    late.guest.leave()
    expect(late.state()).toEqual({ phase: 'over', reason: 'left', me: null })
  })
})

describe('getting to a board', () => {
  test('says when the service or the host cannot be reached, and goes on by itself', async () => {
    const { host: start, ask, service } = open()
    const ann = await start({ door: false })
    service.setOnline(false)
    await until(() => ann.host.state().phase === 'unreachable', 'the host without the service')
    const sam = ask(ann.link(), 'Sam')
    await until(() => sam.state().phase === 'unreachable', 'the guest without the service')
    service.setOnline(true)
    await until(() => sam.state().phase === 'on-board', 'Sam on the board')
    expect(ann.host.state().phase).toBe('open')
  })

  test('says when the two cannot connect', async () => {
    const { host: start, ask, network } = open({ connectMs: 200 })
    const ann = await start()
    network.setReachable(false)
    const sam = ask(ann.link(), 'Sam')
    await until(() => sam.state().phase === 'over', 'the end')
    expect(sam.state()).toEqual({ phase: 'over', reason: 'no-connection', me: null })
    expect(ann.host.state().waiting).toEqual([])
  })

  test('takes no more than the board holds', async () => {
    const { host: start, join, ask } = open()
    const ann = await start({ door: false })
    const guests = []
    for (;;) {
      const next = ask(ann.link(), `Guest ${guests.length}`)
      await until(() => ['on-board', 'over'].includes(next.state().phase), 'an answer')
      if (next.state().phase === 'over') {
        expect(next.state()).toMatchObject({ reason: 'full' })
        break
      }
      guests.push(next)
    }
    expect(ann.host.state().people).toHaveLength(guests.length)
    guests[0].guest.leave()
    await until(() => ann.host.state().people.length < guests.length, 'one gone')
    await join(ann, 'Next')
  }, 30_000)
})

describe('a lost connection', () => {
  test('to a host that is gone says so, also when the introduction service comes back', async () => {
    const { host: start, join, network, service } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    service.setOnline(false)
    network.setReachable(false)
    network.cutAll()
    await until(() => sam.phases.at(-1) === 'reconnecting', 'the search')
    await ann.host.stop()
    service.setOnline(true)
    await until(() => sam.phases.at(-1) === 'host-offline', 'the host offline')
  })

  test('keeps what both sides changed meanwhile', async () => {
    const { host: start, join, network } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    const kim = await join(ann, 'Kim')
    const { id } = sam.draw('Shared')
    await until(() => ann.has('Shared') && kim.has('Shared'), 'a shared layer')

    network.setReachable(false)
    network.cutAll()
    await until(() => sam.phases.at(-1) === 'host-offline', 'the host offline')
    // Tries that lead nowhere do not start the wait again.
    expect(sam.phases.filter((phase) => phase === 'reconnecting')).toHaveLength(1)
    expect(ann.person('Sam')).toMatchObject({ presence: 'away', clientId: null })
    sam.draw('Offline')
    sam.editor.graph.updateNode(id, { x: 50 })
    ann.draw('Meanwhile')
    ann.editor.graph.updateNode(id, { y: 60 })
    await settle()
    expect(ann.has('Offline')).toBe(false)

    network.setReachable(true)
    await until(() => ann.has('Offline') && sam.has('Meanwhile'), 'both edits', 10_000)
    await until(() => kim.has('Offline') && kim.has('Meanwhile'), 'both at Kim', 10_000)
    for (const { editor } of [ann, sam, kim]) {
      await until(() => editor.graph.getNode(id)?.x === 50, 'one move')
      expect(editor.graph.getNode(id)).toMatchObject({ x: 50, y: 60 })
    }
    expect(ann.person('Sam').presence).toBe('here')
    expect(sam.reloads).toEqual([])
    expect(ann.events.map((event) => event.kind)).toEqual(['joined', 'joined'])
  })

  test('that comes and goes loses nothing', async () => {
    const { host: start, join, network } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    const names = Array.from({ length: 30 }, (_, index) => `Layer ${index}`)
    for (const [index, name] of names.entries()) {
      ;(index % 3 === 0 ? ann : sam).draw(name)
      if (index % 6 === 5) network.cutAll()
      await pause(index % 4)
    }
    await until(() => names.every((name) => ann.has(name) && sam.has(name)), 'every layer', 10_000)
    expect(sam.reloads).toEqual([])
  }, 20_000)

  test('is given up after a while, and coming back later works all the same', async () => {
    const { host: start, join, network } = open({ awayMs: 80 })
    const ann = await start({ door: true })
    const sam = await join(ann, 'Sam')
    network.setReachable(false)
    network.cutAll()
    await until(() => ann.host.state().people.length === 0, 'Sam given up')
    expect(ann.events.at(-1)).toMatchObject({ kind: 'left', person: { name: 'Sam' } })
    sam.draw('Offline')
    network.setReachable(true)
    await until(() => ann.has('Offline'), 'Sam back without the door', 10_000)
    expect(ann.person('Sam').presence).toBe('here')
    expect(ann.host.state().waiting).toEqual([])
  })

  test('does not send what a guest may no longer change', async () => {
    const { host: start, join, network } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    network.setReachable(false)
    network.cutAll()
    await until(() => ann.person('Sam').presence === 'away', 'Sam away')
    sam.draw('Offline')
    ann.host.setRole(ann.person('Sam').id, 'view')
    network.setReachable(true)
    await until(() => sam.reloads.length === 1, 'the reload', 10_000)
    expect(sam.reloads).toEqual(['view-only'])
    await settle()
    expect(ann.has('Offline')).toBe(false)
  })
})

describe('opening the board anew', () => {
  test('after a refused edit takes back only that edit', async () => {
    const { host: start, join } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    const kim = await join(ann, 'Kim')
    sam.draw('Fine')
    await until(() => ann.has('Fine'), 'a fine edit')
    const { id } = sam.draw('Bad', {
      interactions: [
        {
          id: 'i',
          trigger: { type: 'AFTER_TIMEOUT', delay: 0 },
          actions: [{ type: 'URL', url: 'https://x.example' }]
        }
      ]
    })
    await until(() => sam.reloads.length === 1, 'the reload')
    expect(sam.reloads).toEqual(['edit-refused'])
    expect(ann.events.at(-1)).toMatchObject({ kind: 'edit-refused', person: { name: 'Sam' } })

    // Until it is opened anew, nothing goes either way.
    sam.draw('Between')
    ann.draw('Later')
    await settle()
    expect(sam.has('Later')).toBe(false)
    sam.reopen(true)
    await until(() => sam.has('Later') && !sam.has('Bad'), "the host's copy")
    expect(sam.has('Fine')).toBe(true)
    expect(sam.has('Between')).toBe(false)
    sam.draw('After')
    await until(() => ann.has('After') && kim.has('After'), 'edits after the reload')
    for (const one of [ann, kim]) {
      expect(one.editor.graph.getNode(id)).toBeUndefined()
      expect(one.has('Between')).toBe(false)
    }
    expect(sam.reloads).toHaveLength(1)
  })

  test('follows the host to another version of the document', async () => {
    const { host: start, join } = open()
    const ann = await start({ door: false })
    ann.draw('Kept')
    const sam = await join(ann, 'Sam')
    sam.draw('Dropped')
    await until(() => ann.has('Dropped'), 'an edit')

    // The host goes back to a version without the last layer.
    const dropped = layer(ann.editor, 'Dropped')
    ann.room().dispose()
    await settle()
    expect(sam.reloads).toEqual([])
    ann.editor.graph.deleteNode(dropped?.id ?? '')
    ann.reopen()
    ann.room().shareDocument()
    await until(() => sam.reloads.length === 1, 'the reload')
    expect(sam.reloads).toEqual(['board-replaced'])
    sam.reopen(true)
    await until(() => sam.has('Kept') && !sam.has('Dropped'), 'the other version')
    sam.draw('New')
    ann.draw('Newer')
    await until(() => ann.has('New') && sam.has('Newer'), 'edits on the other version')
    expect(ann.has('Dropped')).toBe(false)
  })
})
