import { afterEach, describe, expect, test } from 'bun:test'

import type { Introducer } from '@open-pencil/collab/hosting'

import { createIntroducer, MAX_INTRODUCTION_BYTES } from '@/app/collab/hosting/introducer'
import { publishPacket } from '@/app/collab/hosting/mqtt/packet'

import { startBroker, type TestBroker, type TestBrokerOptions } from '#tests/helpers/collab/broker'
import { until } from '#tests/helpers/collab/until'

const TOPIC = 'ab'.repeat(20)
const OTHER_TOPIC = 'cd'.repeat(20)

let brokers: TestBroker[] = []
let introducers: Introducer[] = []

afterEach(async () => {
  for (const introducer of introducers) introducer.close()
  for (const broker of brokers) await broker.close()
  introducers = []
  brokers = []
})

async function broker(options?: TestBrokerOptions) {
  const started = await startBroker(options)
  brokers.push(started)
  return started
}

function introducer(...reached: TestBroker[]) {
  const made = createIntroducer(reached.map(({ url }) => url))
  introducers.push(made)
  return made
}

function receiver() {
  const received: string[] = []
  return {
    received,
    handler: (message: Uint8Array) => received.push(new TextDecoder().decode(message))
  }
}

const bytes = (text: string) => new TextEncoder().encode(text)

describe('introducing through brokers', () => {
  test('contacts nobody until something is followed', async () => {
    const service = await broker()
    const idle = introducer(service)
    await Bun.sleep(30)
    expect(service.connections()).toBe(0)
    idle.subscribe(TOPIC, () => undefined)
    await until(() => idle.connected())
    expect(service.connections()).toBe(1)
  })

  test('a message goes through every broker and nothing is kept there', async () => {
    const [first, second] = [await broker(), await broker({ trickle: true })]
    const [ann, ben] = [introducer(first, second), introducer(first, second)]
    const { received, handler } = receiver()
    ben.subscribe(TOPIC, handler)
    ben.subscribe(OTHER_TOPIC, () => received.push('other'))
    ann.subscribe(OTHER_TOPIC, () => undefined)
    await until(
      () => first.followed().length === 2 && second.followed().length === 2 && ann.connected()
    )
    await until(() => {
      if (first.published.length === 0 || second.published.length === 0) {
        ann.publish(TOPIC, bytes('hi'))
      }
      return first.published.length > 0 && second.published.length > 0 && received.length > 1
    })
    expect(new Set(received)).toEqual(new Set(['hi']))
    const messages = [...first.published, ...second.published]
    expect(messages.some(({ retained }) => retained)).toBe(false)
    expect(messages.every(({ topic }) => topic.endsWith(TOPIC))).toBe(true)
  })

  test('says when another broker comes up, so what the first lost is said again', async () => {
    const [first, late] = [await broker(), await broker()]
    late.pause()
    const ann = introducer(first, late)
    let changes = 0
    ann.onChange(() => changes++)
    ann.subscribe(TOPIC, () => undefined)
    await until(() => ann.connected())
    expect(changes).toBe(1)
    late.resume()
    await until(() => changes === 2)
    expect(late.followed()).toHaveLength(1)
    late.pause()
    await until(() => late.followed().length === 0)
    expect(ann.connected()).toBe(true)
  })

  test('works through one broker while the other is gone or refuses', async () => {
    const [up, down, refusing] = [
      await broker(),
      await broker(),
      await broker({ refuseTopics: true })
    ]
    down.pause()
    const [ann, ben] = [introducer(down, up, refusing), introducer(refusing, down, up)]
    const { received, handler } = receiver()
    ben.subscribe(TOPIC, handler)
    ann.subscribe(OTHER_TOPIC, () => undefined)
    await until(() => ben.connected() && ann.connected())
    ann.publish(TOPIC, bytes('hello'))
    await until(() => received.length > 0)
    expect(received).toEqual(['hello'])
  })

  test('says when it is cut off, and follows its topics again afterwards', async () => {
    const service = await broker()
    const ben = introducer(service)
    const { received, handler } = receiver()
    const seen: boolean[] = []
    ben.onChange(() => seen.push(ben.connected()))
    ben.subscribe(TOPIC, handler)
    await until(() => ben.connected())
    service.pause()
    await until(() => !ben.connected())
    ben.publish(TOPIC, bytes('lost'))
    service.resume()
    await until(() => ben.connected())
    ben.publish(TOPIC, bytes('back'))
    await until(() => received.length > 0)
    expect(received).toEqual(['back'])
    expect(seen).toEqual([true, false, true])
  })

  test('a broker that sends something else is left and tried again', async () => {
    const service = await broker()
    const ben = introducer(service)
    ben.subscribe(TOPIC, () => undefined)
    await until(() => ben.connected())
    service.send(bytes('HTTP/1.1 400'))
    await until(() => service.connections() === 2 && ben.connected())
  })

  test('leaves out messages larger than hosting sends', async () => {
    const service = await broker()
    const ben = introducer(service)
    const { received, handler } = receiver()
    ben.subscribe(TOPIC, handler)
    await until(() => ben.connected())
    ben.publish(TOPIC, new Uint8Array(MAX_INTRODUCTION_BYTES + 1))
    expect(service.published).toHaveLength(0)
    const [topic] = service.followed()
    service.send(publishPacket(topic, new Uint8Array(MAX_INTRODUCTION_BYTES * 3)))
    service.send(publishPacket(topic, bytes('small')))
    await until(() => received.length > 0)
    expect(received).toEqual(['small'])
  })

  test('stops following a topic nobody listens to, and everything once closed', async () => {
    const service = await broker()
    const ben = introducer(service)
    const stop = ben.subscribe(TOPIC, () => undefined)
    ben.subscribe(OTHER_TOPIC, () => undefined)
    await until(() => ben.connected() && service.followed().length === 2)
    stop()
    await until(() => service.followed().length === 1)
    ben.close()
    await until(() => service.followed().length === 0)
    expect(ben.connected()).toBe(false)
    ben.subscribe(TOPIC, () => undefined)
    await Bun.sleep(30)
    expect(service.connections()).toBe(1)
  })
})
