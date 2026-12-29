import { afterEach, describe, expect, test } from 'bun:test'

import { until } from '#collab-tests/hosting/boards'
import { MAX_LINK_CHUNK_BYTES, type PeerLink } from '#collab/hosting/connection'
import { createPool } from '#collab/hosting/wire/pool'
import {
  openLinkSession,
  type LinkSession,
  type LinkSessionOptions
} from '#collab/hosting/wire/session'

import { createMemoryPeerLinks } from '@open-pencil/test-support/collab/memory-transport'

const sessions: LinkSession[] = []
afterEach(() => {
  for (const session of sessions.splice(0)) session.close()
})

/** Connections of one host with several guests, who send and take what they like. */
async function connected(count: number, options: Partial<LinkSessionOptions>) {
  const network = createMemoryPeerLinks()
  const ended: number[] = []
  const got: number[] = []
  const guests: PeerLink[] = []
  const hosts: LinkSession[] = []
  for (let index = 0; index < count; index++) {
    const offer = await network.device().offer()
    const answer = await network.device().answer(offer.description)
    await offer.accept(answer.description)
    const [mine, theirs] = await Promise.all([offer.opened, answer.opened])
    guests.push(theirs)
    const session = openLinkSession({
      // Nothing that is to be sent goes on its way.
      link: { ...mine, waiting: () => Infinity },
      silentMs: 5000,
      maxMessageBytes: 1e8,
      onMessage: ({ length }) => got.push(length),
      onEnd: () => ended.push(index),
      ...options
    })
    sessions.push(session)
    hosts.push(session)
  }
  return { guests, hosts, ended, got }
}

/** A part of a message whose end never comes. */
const part = () => {
  const chunk = new Uint8Array(MAX_LINK_CHUNK_BYTES)
  chunk[0] = 1
  return chunk
}

describe('memory that connections share', () => {
  test('is given up by the one holding the most, until there is enough', () => {
    const pool = createPool(100)
    const gone: string[] = []
    const holder = (name: string) => ({ giveUp: () => gone.push(name) })
    const [a, b, c] = [holder('a'), holder('b'), holder('c')]
    pool.hold(a, 30)
    pool.hold(b, 50)
    pool.hold(c, 20)
    expect(gone).toEqual([])
    pool.hold(a, 31)
    expect(gone).toEqual(['b'])
    pool.hold(c, 69)
    expect(gone).toEqual(['b'])
    pool.hold(a, 0)
    pool.hold(b, 31)
    expect(gone).toEqual(['b'])
    pool.hold(b, 101)
    expect(gone).toEqual(['b', 'b'])
  })

  test('ends who leaves messages unfinished, and nobody else', async () => {
    const most = 10 * MAX_LINK_CHUNK_BYTES
    const { guests, ended, got } = await connected(3, { arriving: createPool(most) })
    guests[0].send(part())
    for (let count = 0; count < 5; count++) guests[1].send(part())
    for (let count = 0; count < 5; count++) guests[2].send(part())
    await until(() => ended.length > 0, 'the end of one')
    expect(ended).toHaveLength(1)
    expect(ended).not.toContain(0)
    guests[0].send(new Uint8Array([2, 7]))
    await until(() => got.length > 0, 'the message of the other')
    expect(got).toEqual([MAX_LINK_CHUNK_BYTES])
  })

  test('ends who takes nothing that is sent, once all of it is too much', async () => {
    const { hosts, ended } = await connected(3, { leaving: createPool(10_000) })
    hosts[0].send(new Uint8Array(1000))
    hosts[1].send(new Uint8Array(6000))
    expect(ended).toEqual([])
    // The one a message is for is not always the one that holds the most.
    hosts[2].send(new Uint8Array(3000))
    expect(ended).toEqual([1])
    hosts[2].sendAhead(new Uint8Array(9000))
    expect(ended).toEqual([1, 2])
  })

  test('counts many small messages for more than their bytes', async () => {
    const { hosts, ended } = await connected(1, { leaving: createPool(10_000) })
    for (let count = 0; count < 50; count++) hosts[0].sendAhead(new Uint8Array(1))
    expect(ended).toEqual([0])
  })
})
