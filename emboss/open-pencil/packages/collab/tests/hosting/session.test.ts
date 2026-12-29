import { afterEach, describe, expect, test } from 'bun:test'

import { pause, until } from '#collab-tests/hosting/boards'
import { MAX_LINK_CHUNK_BYTES, type LinkMedia, type PeerLink } from '#collab/hosting/connection'
import { createVoiceRelay } from '#collab/hosting/host/voice'
import { createAllowance } from '#collab/hosting/wire/limits'
import {
  openLinkSession,
  type LinkSessionOptions,
  type SessionEnd
} from '#collab/hosting/wire/session'

import { createMemoryPeerLinks } from '@open-pencil/test-support/collab/memory-transport'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

async function linkPair(): Promise<[PeerLink, PeerLink]> {
  const network = createMemoryPeerLinks()
  const offer = await network.device().offer()
  const answer = await network.device().answer(offer.description)
  await offer.accept(answer.description)
  return Promise.all([offer.opened, answer.opened])
}

/** One end of a link, with what arrives at it. */
function end(link: PeerLink, options: Partial<LinkSessionOptions> = {}) {
  const got: string[] = []
  const ends: SessionEnd[] = []
  const session = openLinkSession({
    link,
    silentMs: 5000,
    maxMessageBytes: 1e8,
    onMessage: (message) =>
      got.push(message.length > 20 ? `${message.length}` : new TextDecoder().decode(message)),
    onEnd: (reason) => ends.push(reason),
    ...options
  })
  closing.push(() => session.close())
  return { session, got, ends }
}
const text = (value: string) => new TextEncoder().encode(value)

/** A link that sends nothing on until told how much more it takes. */
function slow(link: PeerLink) {
  let waiting = Infinity
  let drained: () => void = () => undefined
  return {
    link: {
      ...link,
      waiting: () => waiting,
      onDrain: (handler: () => void) => (drained = handler)
    },
    open() {
      waiting = 0
      drained()
    }
  }
}

describe('messages over a link', () => {
  test('arrive whole and in order, whatever their size', async () => {
    const [one, two] = await linkPair()
    const [from, to] = [end(one), end(two)]
    const sizes = [0, 1, MAX_LINK_CHUNK_BYTES - 1, MAX_LINK_CHUNK_BYTES, 5_000_000, 30]
    for (const size of sizes) from.session.send(new Uint8Array(size))
    await until(() => to.got.length === sizes.length, 'all of them')
    expect(to.got.map((one) => (Number(one) > 20 ? Number(one) : one.length))).toEqual(sizes)
  })

  test('that are urgent go ahead, and only the last of a kind goes', async () => {
    const [one, two] = await linkPair()
    const to = end(two)
    const held = slow(one)
    const from = end(held.link)
    from.session.send(text('edit'))
    from.session.sendAhead(text('cursor 1'), 'cursor')
    from.session.sendAhead(text('role'))
    from.session.sendAhead(text('cursor 2'), 'cursor')
    held.open()
    await until(() => to.got.length === 3, 'all of them')
    expect(to.got).toEqual(['cursor 2', 'role', 'edit'])
  })

  test('are paced to what the other side takes', async () => {
    const [one, two] = await linkPair()
    const limits = () => ({ bytes: createAllowance(1e6, 1e6), messages: createAllowance(10, 200) })
    const to = end(two, { incoming: limits() })
    const from = end(one, {
      outgoing: { bytes: createAllowance(7e5, 7e5), messages: createAllowance(7, 140) }
    })
    for (let index = 0; index < 40; index++) from.session.send(text(`${index}`))
    expect(to.got.length).toBeLessThan(10)
    await until(() => to.got.length === 40, 'all of them')
    expect(to.ends).toEqual([])
  })
})

describe('what costs this side more time than the other may have', () => {
  const chunk = (value: string) => new Uint8Array([0, ...text(value)])

  /** Reading each message uses up `cost` of 100 ms, which come back at 10 each second. */
  function reader(cost: number, link: PeerLink, options: Partial<LinkSessionOptions> = {}) {
    let now = 0
    const work = createAllowance(100, 10, () => now)
    const got: string[] = []
    const to = end(link, {
      work: () => work,
      onMessage(message) {
        got.push(new TextDecoder().decode(message))
        work.spend(cost)
      },
      ...options
    })
    return { ...to, got, pass: (ms: number) => (now += ms) }
  }

  test('waits its turn, and all of it arrives in order', async () => {
    const [one, two] = await linkPair()
    const to = reader(60, two)
    for (const word of ['a', 'b', 'c', 'd']) one.send(chunk(word))
    await pause(5)
    // The second went past what there was, so what follows waits until that is made up for.
    expect(to.got).toEqual(['a', 'b'])
    to.pass(1e6)
    await until(() => to.got.length === 4, 'the rest')
    expect(to.got).toEqual(['a', 'b', 'c', 'd'])
    expect(to.ends).toEqual([])
  })

  test('counts what it sets off, too', async () => {
    const [one, two] = await linkPair()
    const work = createAllowance(20, 0.001)
    let read = 0
    // As the lines tied to a layer are laid out once the edit that moved it is applied.
    const later = () => {
      const from = performance.now()
      while (performance.now() - from < 40);
    }
    end(two, {
      work: () => work,
      onMessage() {
        read++
        queueMicrotask(() => queueMicrotask(later))
      }
    })
    one.send(chunk('a'))
    await pause(60)
    one.send(chunk('b'))
    await pause(60)
    expect(read).toBe(1)
  })

  test('is still read once the other side is gone', async () => {
    const [one, two] = await linkPair()
    const to = reader(101, two)
    for (const word of ['a', 'b', 'leave']) one.send(chunk(word))
    await pause(5)
    one.close()
    await pause(5)
    expect([to.got, to.ends]).toEqual([['a'], []])
    to.pass(1e6)
    await until(() => to.got.length === 2, 'the next')
    to.pass(1e6)
    await until(() => to.ends.length > 0, 'the end')
    expect([to.got, to.ends]).toEqual([['a', 'b', 'leave'], ['gone']])
  })

  test('puts the other side off once too much of it waits', async () => {
    const [one, two] = await linkPair()
    const to = reader(101, two, { maxWaitingBytes: 2600 })
    for (let index = 0; index < 12; index++) one.send(chunk('a'))
    await until(() => to.ends.length > 0, 'the end')
    expect([to.got, to.ends]).toEqual([['a'], ['limits']])
  })
})

describe('a link', () => {
  test('without a sign of life is given up, and with one is kept', async () => {
    const [one, two] = await linkPair()
    const live = end(one, { silentMs: 90 })
    const quiet = end(two, { silentMs: 90 })
    await pause(300)
    expect(live.ends).toEqual([])
    quiet.session.close()
    const [third, silent] = await linkPair()
    const alone = end(third, { silentMs: 90 })
    silent.onMessage(() => undefined)
    await until(() => alone.ends.length > 0, 'given up')
    expect(alone.ends).toEqual(['gone'])
  })

  test('is given up when too much waits for the other side', async () => {
    const [one] = await linkPair()
    const from = end(slow(one).link, { maxQueuedBytes: 1300 })
    from.session.send(new Uint8Array(900))
    expect(from.ends).toEqual([])
    from.session.send(new Uint8Array(200))
    expect(from.ends).toEqual(['gone'])
  })

  test.each([
    ['a message too long', [0, new Uint8Array(101)]],
    ['a message in tiny parts', [1, new Uint8Array(1)]],
    ['too much at once', [3, new Uint8Array(2000)]]
  ] as const)('is cut for %s', async (_what, [kind, data]) => {
    const [one, two] = await linkPair()
    const to = end(two, {
      maxMessageBytes: 100,
      incoming: { bytes: createAllowance(1000, 1), messages: createAllowance(100, 1) }
    })
    const chunk = new Uint8Array(data.length + 1)
    chunk[0] = kind
    one.send(chunk)
    await until(() => to.ends.length > 0, 'cut')
    expect(to.ends).toEqual(['limits'])
    expect(to.got).toEqual([])
  })

  test('is kept when this side was too busy to hear the other', async () => {
    const [one, two] = await linkPair()
    const [busy, other] = [end(one, { silentMs: 60 }), end(two, { silentMs: 5000 })]
    for (let round = 0; round < 3; round++) {
      const until = performance.now() + 150
      while (performance.now() < until);
      await pause(1)
      expect(busy.ends).toEqual([])
      other.session.send(text('here'))
      await pause(25)
    }
    expect(busy.ends).toEqual([])
    // Once it has the time to listen, silence means what it always does.
    await until(() => busy.ends.length > 0, 'the end')
    expect(busy.ends).toEqual(['gone'])
  })

  test('ends with its last words', async () => {
    const [one, two] = await linkPair()
    const [from, to] = [end(one), end(two)]
    const finished = from.session.finish(text('bye'), 60)
    from.session.send(text('more'))
    await until(() => to.got.length === 1, 'the last words')
    expect(to.got).toEqual(['bye'])
    await finished
    await until(() => to.ends.length === 1, 'the end')
    expect(from.ends).toEqual([])
  })
})

test('an allowance refills with time and never past its burst', () => {
  let now = 0
  const allowance = createAllowance(10, 5, () => now)
  expect([allowance.take(10), allowance.take()]).toEqual([true, false])
  expect(allowance.waitMs(5)).toBe(1000)
  now = 1000
  expect([allowance.take(5), allowance.take()]).toEqual([true, false])
  now = 1e9
  expect([allowance.take(11), allowance.take(10)]).toEqual([false, true])
  // A clock set back takes nothing away.
  now = 0
  expect(allowance.waitMs(1)).toBe(200)
})

test('voices reach everyone else in the call and nobody outside it', () => {
  const calls = new Map([
    ['sam', true],
    ['kim', true],
    ['lee', false]
  ])
  const heard = new Map<string, Map<string, MediaStreamTrack>>()
  const mediaOf = (guest: string): LinkMedia => {
    const labels = heard.get(guest) ?? new Map<string, MediaStreamTrack>()
    heard.set(guest, labels)
    return {
      send: (label, track) => void labels.set(label, track),
      stop: (label) => void labels.delete(label),
      onTrack: () => undefined,
      connection: () => undefined
    }
  }
  const relay = createVoiceRelay({
    guests: () => calls.keys(),
    inCall: (guest) => calls.get(guest) ?? false,
    mediaOf
  })
  const voice = (id: string) => ({ id }) as MediaStreamTrack
  const hearing = () =>
    Object.fromEntries(Array.from(heard, ([guest, labels]) => [guest, [...labels.keys()]]))
  for (const guest of calls.keys()) relay.hear(guest, voice(guest))
  expect(hearing()).toEqual({ sam: ['kim'], kim: ['sam'], lee: [] })
  calls.set('lee', true)
  relay.update()
  expect(hearing()).toEqual({ sam: ['kim', 'lee'], kim: ['sam', 'lee'], lee: ['sam', 'kim'] })
  calls.set('sam', false)
  relay.update()
  expect(hearing()).toEqual({ sam: [], kim: ['lee'], lee: ['kim'] })
  relay.hear('kim', null)
  expect(hearing().lee).toEqual([])
  calls.delete('lee')
  relay.forget('lee')
  expect(hearing().kim).toEqual([])
})
