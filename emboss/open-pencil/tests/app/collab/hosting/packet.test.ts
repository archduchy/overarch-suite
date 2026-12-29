import { describe, expect, test } from 'bun:test'

import {
  connectPacket,
  createPacketReader,
  publishPacket,
  subscribePacket
} from '@/app/collab/hosting/mqtt/packet'

const LIMIT = 1000

function bytes(...values: number[]) {
  return new Uint8Array(values)
}

function together(...parts: Uint8Array[]) {
  return new Uint8Array(parts.flatMap((part) => [...part]))
}

describe('MQTT packets', () => {
  test('a connection leaves no session, name, or password with the broker', () => {
    expect([...connectPacket('ab', 150)]).toEqual([
      0x10, 14, 0, 4, 77, 81, 84, 84, 4, 0x02, 0, 150, 0, 2, 97, 98
    ])
  })

  test('topics are asked for without delivery guarantees', () => {
    expect([...subscribePacket(258, ['a', 'b'])]).toEqual([
      0x82, 10, 1, 2, 0, 1, 97, 0, 0, 1, 98, 0
    ])
  })

  test('a published message reads back, however the stream is cut', () => {
    const payload = new Uint8Array(300).map((_, index) => index)
    const packet = publishPacket('t/1', payload)
    const reader = createPacketReader(LIMIT)
    const read = [...together(packet, packet)].flatMap((byte) => reader.push(bytes(byte)) ?? [])
    expect(read).toEqual([
      { kind: 'message', topic: 't/1', payload },
      { kind: 'message', topic: 't/1', payload }
    ])
  })

  test('packets over the limit are passed over, and the next one still reads', () => {
    const large = publishPacket('t', new Uint8Array(LIMIT))
    const small = publishPacket('t', bytes(1))
    const whole = createPacketReader(LIMIT)
    expect(whole.push(together(large, small))).toHaveLength(1)
    const cut = createPacketReader(LIMIT)
    expect(cut.push(large.subarray(0, 40))).toEqual([])
    expect(cut.push(together(large.subarray(40), small))).toHaveLength(1)
  })

  test('messages a broker kept are not delivered', () => {
    const packet = publishPacket('t', bytes(1))
    packet[0] |= 1
    expect(createPacketReader(LIMIT).push(packet)).toEqual([{ kind: 'other' }])
  })

  test.each([
    ['a length that never ends', bytes(0x30, 0xff, 0xff, 0xff, 0xff)],
    ['a packet of an absurd size', bytes(0x30, 0xff, 0xff, 0xff, 0x7f)],
    ['a topic longer than its packet', bytes(0x30, 3, 0, 9, 97)],
    ['a message with a delivery guarantee', bytes(0x32, 5, 0, 1, 97, 0, 1)],
    ['a packet only clients send', bytes(0x82, 0)],
    ['an answer cut short', bytes(0x90, 2, 0, 1)],
    ['text in place of packets', new TextEncoder().encode('HTTP/1.1 400')]
  ])('refuses %s', (_, stream) => {
    expect(createPacketReader(LIMIT).push(stream)).toBeNull()
  })

  test('says whether a broker took the connection and the topics', () => {
    const reader = createPacketReader(LIMIT)
    expect(reader.push(bytes(0x20, 2, 0, 0, 0x20, 2, 0, 5))).toEqual([
      { kind: 'connected', accepted: true },
      { kind: 'connected', accepted: false }
    ])
    expect(reader.push(bytes(0x90, 3, 1, 2, 0, 0x90, 4, 1, 3, 0, 0x80))).toEqual([
      { kind: 'subscribed', id: 258, accepted: true },
      { kind: 'subscribed', id: 259, accepted: false }
    ])
  })
})
