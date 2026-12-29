import { afterEach, describe, expect, spyOn, test } from 'bun:test'

import {
  createBoards,
  settle,
  until,
  type Boards,
  type TestHost
} from '#collab-tests/hosting/boards'
import {
  impostor,
  intruders,
  inviteOf,
  type Intruder,
  nameOn,
  NOTHING,
  presenceOf,
  renamed
} from '#collab-tests/hosting/hostile'
import { MAX_LINK_CHUNK_BYTES } from '#collab/hosting/connection'
import { openSealedChannel } from '#collab/hosting/introduction/seal'
import { HOSTING_PROTOCOL } from '#collab/hosting/link'
import { GUEST_CONTROL_BYTES, HOST_LIMITS } from '#collab/hosting/wire/limits'
import { decodeMessage, encodeControl, type RoomAction } from '#collab/hosting/wire/messages'
import { hostControlSchema } from '#collab/hosting/wire/schema'
import { COLLAB_ACTIONS, encodeSyncReplyFromUpdate } from '#collab/room/protocol'
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import * as Y from 'yjs'

let boards: Boards = createBoards()
const undo: (() => void)[] = []
const open = (...options: Parameters<typeof createBoards>): Boards =>
  (boards = createBoards(...options))
afterEach(async () => {
  for (const step of undo.splice(0)) step()
  await boards.close()
})

const { intruder, insider, another } = intruders(() => boards, undo)

describe('the introduction service', () => {
  test('learns neither who is on the board nor where they are', async () => {
    const { host: start, join, service } = open()
    const ann = await start({ door: false })
    await join(ann, 'Sam')
    await ann.host.replaceLink()
    const seen = service.published.map(
      ({ topic, message }) => topic + new TextDecoder('latin1').decode(message)
    )
    expect(seen.length).toBeGreaterThan(3)
    for (const text of seen) {
      expect(text).not.toMatch(/Ann|Sam|Launch|candidate|fingerprint|knock|emboss/i)
    }
    // Nothing sealed is ever the same twice, and the topics say nothing about the link.
    const invite = ann.link().split('/').at(-1) ?? ''
    for (const { topic } of service.published) expect(invite).not.toContain(topic.slice(0, 8))
  })

  test('shows someone else with the link no addresses', async () => {
    const { host: start, join, service } = open()
    const ann = await start({ door: false })
    const invite = inviteOf(ann.link())
    await join(ann, 'Sam')
    const channel = await openSealedChannel(invite.secret, invite.room)
    let opened = 0
    for (const { message } of service.published) {
      for (const direction of ['to-host', 'to-guest'] as const) {
        const plain = await channel.open(direction, message)
        if (!plain) continue
        opened++
        expect(new TextDecoder('latin1').decode(plain)).not.toMatch(/candidate|fingerprint|192\.0/)
      }
    }
    expect(opened).toBeGreaterThanOrEqual(4)
  })

  test('cannot bring anyone in, or anything about, by repeating what was said', async () => {
    const { host: start, join, service, network } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    const said = [...service.published]
    for (const { topic, message } of [...said, ...said.toReversed()]) service.inject(topic, message)
    await settle()
    expect(ann.host.state().people).toHaveLength(1)
    expect(network.open()).toBe(1)
    expect(sam.phases.at(-1)).toBe('live')

    sam.guest.leave()
    await until(() => ann.host.state().people.length === 0, 'Sam gone')
    for (const { topic, message } of said) service.inject(topic, message)
    await settle()
    expect(ann.host.state().people).toEqual([])
    await until(() => network.open() === 0, 'nothing open')
  })

  test('does not keep the host from guests by flooding it', async () => {
    const { host: start, join, service } = open()
    const ann = await start({ door: false })
    const invite = inviteOf(ann.link())
    const channel = await openSealedChannel(invite.secret, invite.room)
    const topic = channel.topic('to-host')
    for (let index = 0; index < 100; index++) {
      service.inject(topic, crypto.getRandomValues(new Uint8Array(1 + index * 3)))
    }
    service.inject(topic, new Uint8Array(200_000))
    service.inject(channel.topic('to-guest'), new Uint8Array(50))
    await join(ann, 'Sam')
  })

  test('does not keep guests out by using up what they may say', async () => {
    const { host: start, join, service } = open()
    const ann = await start({ door: false })
    const invite = inviteOf(ann.link())
    const topic = (await openSealedChannel(invite.secret, invite.room)).topic('to-host')
    const flood = () => {
      for (let index = 0; index < HOST_LIMITS.burstKnocks * 2; index++) {
        service.inject(topic, crypto.getRandomValues(new Uint8Array(64)))
      }
    }
    flood()
    const flooding = setInterval(flood, 250)
    undo.push(() => clearInterval(flooding))
    await join(ann, 'Sam')
  })
})

describe('a member with two connections', () => {
  const isIn = (one: Intruder) => one.last('welcome') !== undefined

  test('is off the board for good once they leave on one of them', async () => {
    const { host: start, network } = open()
    const ann = await start({ door: false })
    const mallory = await insider(ann)
    const second = await another(ann, mallory)
    mallory.say({ type: 'leave' })
    await until(() => ann.host.state().people.length === 0, 'gone')
    second.hello()
    await until(() => second.status.ended, 'the other one closed')
    expect(isIn(second)).toBe(false)
    expect(ann.host.state().people).toEqual([])
    await until(() => network.open() === 0, 'nothing open')
  })

  test('is off the board for good once removed, also by the link', async () => {
    const { host: start } = open()
    const ann = await start({ door: false })
    const mallory = await insider(ann)
    const [second, stranger] = [await another(ann, mallory), await intruder(ann.link())]
    const removed = ann.host.remove(ann.person('Mallory').id)
    // Before the new link is there, the old one brings nobody in.
    second.hello()
    stranger.hello('Mallory')
    await removed
    await until(() => second.status.ended && stranger.status.ended, 'both closed')
    expect([isIn(second), isIn(stranger)]).toEqual([false, false])
    expect(stranger.last('over')).toEqual({ type: 'over', reason: 'replaced' })
    expect(ann.host.state().people).toEqual([])
  })

  test('is off the board for good once dropped for breaking the limits', async () => {
    const { host: start } = open()
    const ann = await start({ door: false })
    const mallory = await insider(ann)
    const second = await another(ann, mallory)
    for (let index = 0; index < HOST_LIMITS.burstMessages + 1000; index++) {
      mallory.send(COLLAB_ACTIONS.awareness, new Uint8Array(1))
    }
    await until(() => ann.events.at(-1)?.kind === 'dropped', 'put off')
    second.hello()
    await until(() => second.status.ended, 'the other one closed')
    expect(isIn(second)).toBe(false)
  })

  test('has the last of them alone, in the role they have by then', async () => {
    const { host: start } = open()
    const ann = await start({ door: false })
    const mallory = await insider(ann)
    const second = await another(ann, mallory)
    ann.host.setRole(ann.person('Mallory').id, 'view')
    await ann.host.replaceLink()
    second.hello()
    await until(() => isIn(second) && mallory.status.ended, 'the first one closed')
    expect(second.last('welcome')?.me.role).toBe('view')
    expect(ann.host.state().people).toHaveLength(1)
    second.doc.clientID = mallory.doc.clientID + 1
    Y.applyUpdateV2(second.doc, Y.encodeStateAsUpdateV2(ann.room().ydoc))
    const seat = await second.openBoard()
    second.send(COLLAB_ACTIONS.yjsUpdate, renamed(second.doc, 'Mine'))
    await until(() => second.last('reload')?.seat === seat, 'the refusal')
    expect(second.last('reload')?.reason).toBe('view-only')
    expect(nameOn(ann)).toBe('Launch')
  })

  test('has none left once hosting stops', async () => {
    const { host: start, network } = open()
    const ann = await start({ door: false })
    const mallory = await insider(ann)
    const second = await another(ann, mallory)
    const stopping = ann.host.stop()
    second.hello()
    await stopping
    await until(() => network.open() === 0, 'nothing open')
    expect(isIn(second)).toBe(false)
  })
})

describe('someone posing as the host', () => {
  test('gets no guest, even with the link', async () => {
    const { host: start, ask } = open()
    const ann = await start({ door: false })
    const link = ann.link()
    await ann.host.stop()
    const believers = await impostor(boards, undo, link, 'here')
    const sam = ask(link, 'Sam')
    await until(() => sam.state().phase === 'waiting-for-host', 'nobody believed')
    await settle()
    expect(believers).toEqual([])
    expect(sam.phases).toEqual(['waiting-for-host'])
  })

  test('cannot end the visit of a guest with a refusal of its own', async () => {
    const { host: start, ask } = open()
    const ann = await start({ door: false })
    await impostor(boards, undo, ann.link(), 'ended')
    const sam = ask(ann.link(), 'Sam')
    await until(() => sam.state().phase === 'on-board', 'the real host')
  })
})

describe('a message that unpacks to far more than it is', () => {
  /** An edit of `count` empty records under one name, two bytes each before it is packed. */
  function records(doc: Y.Doc, count: number): Uint8Array {
    const since = Y.encodeStateVector(doc)
    doc.getMap('meta').set(
      'name',
      Array.from({ length: count }, () => ({}))
    )
    return Y.encodeStateAsUpdateV2(doc, since)
  }

  test('about the visit is left packed', async () => {
    const { host: start } = open()
    const ann = await start({ door: false })
    const mallory = await insider(ann)
    const long = { type: 'leave', more: 'x'.repeat(HOST_LIMITS.doorMessageBytes) } as const
    mallory.say(long)
    await settle()
    expect(ann.host.state().people).toHaveLength(1)
    mallory.say({ type: 'leave' })
    await until(() => ann.host.state().people.length === 0, 'gone')
  })

  test("about the visit is left packed on a guest's side too", () => {
    const peers = Array.from({ length: 20_000 }, (_, index) => `peer-${index}`)
    const long = encodeControl({ type: 'peers', seat: 1, peers })
    expect(decodeMessage(hostControlSchema, long, long.length)).not.toBeNull()
    expect(decodeMessage(hostControlSchema, long, GUEST_CONTROL_BYTES)).toBeNull()
  })

  test('is refused as an edit before its values are built', async () => {
    const { host: start } = open()
    const reports: string[] = []
    const report = (_what: string, error: unknown) => reports.push(String(error))
    const ann = await start({ door: false, report })
    const mallory = await insider(ann)
    const update = records(mallory.doc, HOST_LIMITS.editValues + 10)
    const seat = await mallory.openBoard()
    mallory.send(COLLAB_ACTIONS.yjsUpdate, update)
    await until(() => mallory.last('reload')?.seat === seat, 'the refusal')
    expect(reports).toEqual(['Error: It holds more than one edit may'])
    expect(nameOn(ann)).toBe('Launch')
  }, 20_000)

  test('is not even read from someone who may only look', async () => {
    const { host: start } = open()
    const ann = await start({ door: false, defaultRole: 'view' })
    const mallory = await insider(ann)
    const read = spyOn(Y, 'decodeUpdateV2')
    try {
      const seat = await mallory.openBoard()
      mallory.send(COLLAB_ACTIONS.yjsUpdate, records(mallory.doc, 10))
      await until(() => mallory.last('reload')?.seat === seat, 'the refusal')
      expect(mallory.last('reload')?.reason).toBe('view-only')
      expect(read).not.toHaveBeenCalled()
    } finally {
      read.mockRestore()
    }
  })
})

describe('someone at the door', () => {
  test('can say nothing but hello', async () => {
    const { host: start } = open()
    const ann = await start()
    const mallory = await intruder(ann.link())
    mallory.send(COLLAB_ACTIONS.yjsUpdate, renamed(mallory.doc, 'Mine'))
    mallory.say({ type: 'open', seat: 1, board: 1, clientId: 5 })
    mallory.hello()
    await until(() => mallory.last('door') !== undefined, 'the door')
    mallory.hello('Ann')
    mallory.say({ type: 'open', seat: 1, board: 1, clientId: 5 })
    mallory.send(COLLAB_ACTIONS.syncStep1, NOTHING)
    mallory.send(COLLAB_ACTIONS.yjsUpdate, renamed(mallory.doc, 'Mine'))
    await settle()
    expect(ann.host.state().waiting.map((one) => one.name)).toEqual(['Mallory'])
    expect(ann.host.state().people).toEqual([])
    expect(mallory.controls.map((one) => one.type)).toEqual(['door'])
    expect(mallory.rooms).toEqual([])
    expect(nameOn(ann)).toBe('Launch')
  })

  test('is cut off for a long message, and for saying nothing', async () => {
    const { host: start, network } = open({ connectMs: 200 })
    const ann = await start()
    const loud = await intruder(ann.link())
    loud.session.send(new Uint8Array(HOST_LIMITS.doorMessageBytes + 1))
    await until(() => loud.status.ended, 'the loud one cut off')
    const silent = await intruder(ann.link())
    await until(() => silent.status.ended, 'the silent one cut off')
    expect(network.open()).toBe(0)
    expect(ann.host.state().waiting).toEqual([])
  })

  test('with another version is told so', async () => {
    const { host: start } = open()
    const ann = await start()
    const mallory = await intruder(ann.link())
    mallory.say({ type: 'hello', version: HOSTING_PROTOCOL + 1, name: 'Old' })
    await until(() => mallory.last('over') !== undefined, 'the answer')
    expect(mallory.last('over')).toEqual({ type: 'over', reason: 'version' })
  })
})

describe('a guest who does not keep to the rules', () => {
  test('cannot open the board as the host or as another guest', async () => {
    const { host: start, join } = open()
    const ann = await start({ door: false })
    ann.draw('Something')
    const sam = await join(ann, 'Sam')
    const mallory = await intruder(ann.link())
    mallory.hello()
    for (const client of [ann.room().ydoc.clientID, sam.room().ydoc.clientID]) {
      const seat = await mallory.openBoard(client)
      await until(() => mallory.last('reload')?.seat === seat, 'the refusal')
      mallory.send(COLLAB_ACTIONS.syncStep1, NOTHING)
      await settle()
      expect(mallory.rooms).toEqual([])
    }
    expect(ann.person('Mallory').clientId).toBeNull()
    expect(ann.person('Sam').clientId).toBe(sam.room().ydoc.clientID)
  })

  test('has no edit taken as someone else, or unreadable', async () => {
    const { host: start } = open()
    const ann = await start({ door: false })
    const mallory = await insider(ann)
    const other = new Y.Doc()
    Y.applyUpdateV2(other, Y.encodeStateAsUpdateV2(mallory.doc))
    const attacks: [RoomAction, Uint8Array][] = [
      [COLLAB_ACTIONS.yjsUpdate, renamed(other, 'Mine')],
      [COLLAB_ACTIONS.yjsUpdate, utf8ToBytes('not an update')],
      [COLLAB_ACTIONS.syncReply, utf8ToBytes('not a reply')],
      [
        COLLAB_ACTIONS.syncReply,
        encodeSyncReplyFromUpdate(Y.encodeStateAsUpdateV2(other), Y.encodeStateVector(mallory.doc))
      ]
    ]
    for (const [action, data] of attacks) {
      const seat = await mallory.openBoard()
      mallory.send(action, data)
      await until(() => mallory.last('reload')?.seat === seat, 'the refusal')
      // What follows on the refused copy counts no more.
      mallory.send(COLLAB_ACTIONS.yjsUpdate, renamed(mallory.doc, 'After'))
      await settle()
      expect(nameOn(ann)).toBe('Launch')
    }
    expect(ann.events.filter((event) => event.kind === 'edit-refused')).toHaveLength(4)
  })

  test('is put off the board after refusals without end, and stays off', async () => {
    const { host: start } = open()
    const ann = await start({ door: false })
    const mallory = await insider(ann)
    for (let turn = 0; turn < 20 && !mallory.last('over'); turn++) {
      const seat = await mallory.openBoard()
      mallory.send(COLLAB_ACTIONS.yjsUpdate, utf8ToBytes('not an update'))
      await until(
        () => mallory.last('reload')?.seat === seat || mallory.last('over') !== undefined,
        'an answer'
      )
    }
    expect(mallory.last('over')).toEqual({ type: 'over', reason: 'limits' })
    expect(ann.host.state().people).toEqual([])
    expect(ann.events.at(-1)).toMatchObject({ kind: 'dropped', person: { name: 'Mallory' } })
  })

  test.each([
    ['messages', (mallory: Intruder) => mallory.send(COLLAB_ACTIONS.awareness, new Uint8Array(1))],
    ['requests for the board', (m: Intruder) => m.send(COLLAB_ACTIONS.syncStep1, NOTHING)],
    ['copies of the board', (m: Intruder) => void m.openBoard()],
    [
      'answers to unpack',
      (m: Intruder) =>
        m.send(
          COLLAB_ACTIONS.syncReply,
          encodeSyncReplyFromUpdate(Y.encodeStateAsUpdateV2(new Y.Doc()), NOTHING)
        )
    ]
  ])('is put off the board for a flood of %s', async (_what, flood) => {
    const { host: start, join } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    const mallory = await insider(ann)
    for (let index = 0; index < HOST_LIMITS.burstMessages + 1000; index++) flood(mallory)
    await until(() => ann.events.at(-1)?.kind === 'dropped', 'put off')
    sam.draw('Still here')
    await until(() => ann.has('Still here'), 'the others unharmed')
  })

  test('is put off the board for more than a message may hold', async () => {
    const { host: start } = open()
    const ann = await start({ door: false })
    const mallory = await insider(ann)
    // The parts of one message that never ends.
    const part = new Uint8Array(MAX_LINK_CHUNK_BYTES)
    part[0] = 1
    for (let sent = 0; sent <= HOST_LIMITS.messageBytes + part.length; sent += part.length) {
      mallory.session.link.send(part)
    }
    await until(() => ann.events.at(-1)?.kind === 'dropped', 'put off')
  })

  test('speaks for nobody else in what others see of the people here', async () => {
    const { host: start, join } = open()
    const ann = await start({ door: false })
    const sam = await join(ann, 'Sam')
    for (const [one, name] of [
      [ann, 'Ann'],
      [sam, 'Sam']
    ] as const) {
      one.room().awareness.setLocalStateField('user', { name, color: 'blue' })
    }
    const mallory = await insider(ann)
    const samClient = sam.room().ydoc.clientID
    const annClient = ann.room().ydoc.clientID
    const own = mallory.doc.clientID
    const statesOn = (one: { room: TestHost['room'] }) => one.room().awareness.getStates()
    await until(() => statesOn(ann).has(samClient), 'Sam shown')
    mallory.send(
      COLLAB_ACTIONS.awareness,
      presenceOf([
        [samClient, 999, null],
        [annClient, 999, { user: { name: 'Fake' } }],
        [own, 1, { user: { name: 'Ann', color: 'red' }, cursor: { x: 1 }, constructor: { a: 1 } }]
      ])
    )
    await until(() => statesOn(sam).has(own), 'Mallory shown')
    for (const one of [ann, sam]) {
      expect(statesOn(one).get(own)).toEqual({
        user: { name: 'Mallory', color: 'red' },
        cursor: { x: 1 }
      })
      expect(statesOn(one).get(samClient)?.user).toMatchObject({ name: 'Sam' })
      expect(statesOn(one).get(annClient)?.user?.name).not.toBe('Fake')
    }
    // Neither a huge one nor one for a client nobody opened the board as.
    mallory.send(COLLAB_ACTIONS.awareness, presenceOf([[own, 2, { x: 'x'.repeat(60_000) }]]))
    mallory.send(COLLAB_ACTIONS.awareness, presenceOf([[12345, 1, { user: { name: 'Ghost' } }]]))
    await settle()
    expect(statesOn(sam).get(own)).not.toHaveProperty('x')
    expect(statesOn(sam).has(12345)).toBe(false)
  })

  test('has nothing passed on that only the host shares', async () => {
    const { host: start, join } = open()
    const ann = await start({ door: false })
    const watcher = await insider(ann)
    const mallory = await insider(ann)
    await join(ann, 'Sam')
    await settle()
    const before = watcher.rooms.length
    mallory.send(COLLAB_ACTIONS.agentPreview, utf8ToBytes('{}'))
    mallory.session.send(new Uint8Array([1, 1, 200, 0]))
    mallory.session.send(new Uint8Array([7]))
    mallory.session.send(concatBytes(new Uint8Array([0]), utf8ToBytes('nonsense')))
    await settle()
    expect(watcher.rooms.slice(before).map((message) => message.action)).not.toContain(
      COLLAB_ACTIONS.agentPreview
    )
    expect(mallory.status.ended).toBe(false)
  })

  test('is cut off at once when removed', async () => {
    const { host: start } = open()
    const ann = await start({ door: false })
    const mallory = await insider(ann)
    await ann.host.remove(ann.person('Mallory').id)
    mallory.send(COLLAB_ACTIONS.yjsUpdate, renamed(mallory.doc, 'After'))
    await settle()
    expect(nameOn(ann)).toBe('Launch')
    expect(mallory.last('over')).toEqual({ type: 'over', reason: 'removed' })
  })
})
