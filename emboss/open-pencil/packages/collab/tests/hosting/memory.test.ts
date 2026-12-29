import { describe, expect, test } from 'bun:test'

import { screenDescription } from '#collab/hosting/description'

import {
  createMemoryIntroducer,
  createMemoryPeerLinks
} from '@open-pencil/test-support/collab/memory-transport'

const tick = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
const bytes = (...values: number[]) => Uint8Array.from(values)

describe('hosting in memory', () => {
  test('the service carries messages while it is online and both sides are connected', async () => {
    const service = createMemoryIntroducer()
    const [host, guest] = [service.connect(), service.connect()]
    const heard: number[] = []
    let changes = 0
    host.onChange(() => changes++)
    host.subscribe('board', (message) => heard.push(message[0]))
    guest.publish('board', bytes(1))
    await tick()
    service.setOnline(false)
    expect(host.connected()).toBe(false)
    guest.publish('board', bytes(2))
    service.setOnline(true)
    guest.publish('board', bytes(3))
    await tick()
    expect(heard).toEqual([1, 3])
    expect(changes).toBe(2)
    expect(service.followed()).toBe(1)
    host.close()
    expect(service.followed()).toBe(0)
  })

  test('an offer and its answer make one connection, which either side or the network ends', async () => {
    const network = createMemoryPeerLinks()
    const offer = await network.device().offer()
    expect(screenDescription(offer.description)).toBe(offer.description)
    const answer = await network.device().answer(offer.description)
    await offer.accept(answer.description)
    const [guest, host] = await Promise.all([offer.opened, answer.opened])
    const heard: number[] = []
    guest.send(bytes(1))
    await tick()
    host.onMessage((chunk) => heard.push(chunk[0]))
    guest.send(bytes(2))
    await tick()
    expect(heard).toEqual([1, 2])
    let ended = 0
    guest.onClose(() => ended++)
    host.onClose(() => ended++)
    expect(network.open()).toBe(1)
    network.cutAll()
    await tick()
    expect(ended).toBe(2)
    guest.send(bytes(3))
    await tick()
    expect(heard).toEqual([1, 2])
  })

  test('devices that cannot reach each other never connect', async () => {
    const network = createMemoryPeerLinks()
    network.setReachable(false)
    const offer = await network.device().offer()
    const answer = await network.device().answer(offer.description)
    await offer.accept(answer.description)
    offer.close()
    expect(await offer.opened.catch(() => 'closed')).toBe('closed')
    expect(network.open()).toBe(0)
  })
})
