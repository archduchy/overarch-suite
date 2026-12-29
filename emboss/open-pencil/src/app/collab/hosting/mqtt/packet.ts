/** The packets of MQTT 3.1.1 that following and publishing short messages takes. */
export type MqttPacket =
  /** The broker's answer to `connect`. */
  | { kind: 'connected'; accepted: boolean }
  | { kind: 'message'; topic: string; payload: Uint8Array }
  /** The broker's answer to the `subscribe` with this ID. */
  | { kind: 'subscribed'; id: number; accepted: boolean }
  /** Anything else a broker may send, such as the answer to a ping. */
  | { kind: 'other' }

const PROTOCOL_NAME = 'MQTT'
const PROTOCOL_LEVEL = 4
const CLEAN_SESSION = 0x02

const CONNECT = 0x10
const CONNECT_ANSWER = 0x20
const PUBLISH = 0x30
const PUBLISH_FLAGS = 0x0f
const RETAINED = 0x01
const SUBSCRIBE = 0x82
const SUBSCRIBE_ANSWER = 0x90
const UNSUBSCRIBE = 0xa2
const UNSUBSCRIBE_ANSWER = 0xb0
const PING_ANSWER = 0xd0

/** What a broker may send besides messages. */
const ANSWERS: ReadonlySet<number> = new Set([
  CONNECT_ANSWER,
  SUBSCRIBE_ANSWER,
  UNSUBSCRIBE_ANSWER,
  PING_ANSWER
])

/** The answer of a broker that takes a subscription at quality of service 0. */
const GRANTED = 0

const MAX_LENGTH_BYTES = 4
const MAX_TOPIC_BYTES = 0xffff
/** A broker that announces a packet beyond this is not one these messages go through. */
const MAX_PACKET_BYTES = 1024 * 1024

export const PING = new Uint8Array([0xc0, 0])
export const DISCONNECT = new Uint8Array([0xe0, 0])

const encoder = new TextEncoder()

function uint16(value: number): number[] {
  return [value >> 8, value & 0xff]
}

function text(value: string): number[] {
  const bytes = encoder.encode(value)
  if (bytes.length > MAX_TOPIC_BYTES) throw new RangeError('Text too long for MQTT')
  return [...uint16(bytes.length), ...bytes]
}

function packet(header: number, body: readonly number[], payload?: Uint8Array): Uint8Array {
  const length: number[] = []
  let rest = body.length + (payload?.length ?? 0)
  do {
    const low = rest % 128
    rest = Math.floor(rest / 128)
    length.push(rest > 0 ? low | 0x80 : low)
  } while (rest > 0)
  const start = 1 + length.length + body.length
  const bytes = new Uint8Array(start + (payload?.length ?? 0))
  bytes.set([header, ...length, ...body])
  if (payload) bytes.set(payload, start)
  return bytes
}

/** Opens a session that leaves nothing behind on the broker and names nobody. */
export function connectPacket(clientId: string, keepAliveSeconds: number): Uint8Array {
  return packet(CONNECT, [
    ...text(PROTOCOL_NAME),
    PROTOCOL_LEVEL,
    CLEAN_SESSION,
    ...uint16(keepAliveSeconds),
    ...text(clientId)
  ])
}

export function subscribePacket(id: number, topics: readonly string[]): Uint8Array {
  return packet(SUBSCRIBE, [...uint16(id), ...topics.flatMap((topic) => [...text(topic), 0])])
}

export function unsubscribePacket(id: number, topic: string): Uint8Array {
  return packet(UNSUBSCRIBE, [...uint16(id), ...text(topic)])
}

/** A message sent once, to whoever follows the topic now; the broker keeps no copy. */
export function publishPacket(topic: string, payload: Uint8Array): Uint8Array {
  return packet(PUBLISH, text(topic), payload)
}

function readMessage(flags: number, body: Uint8Array): MqttPacket | null {
  // Only quality of service 0 was asked for, and every other one carries an ID as well.
  if ((flags & ~RETAINED) !== 0 || body.length < 2) return null
  const topicEnd = 2 + ((body[0] << 8) | body[1])
  if (body.length < topicEnd) return null
  // Nothing here is ever published to be kept, so a kept message is not one of ours.
  if (flags & RETAINED) return { kind: 'other' }
  const topic = new TextDecoder().decode(body.subarray(2, topicEnd))
  return { kind: 'message', topic, payload: body.slice(topicEnd) }
}

function readPacket(header: number, body: Uint8Array): MqttPacket | null {
  if ((header & ~PUBLISH_FLAGS) === PUBLISH) return readMessage(header & PUBLISH_FLAGS, body)
  switch (header) {
    case CONNECT_ANSWER:
      return body.length === 2 ? { kind: 'connected', accepted: body[1] === 0 } : null
    case SUBSCRIBE_ANSWER:
      if (body.length < 3) return null
      return {
        kind: 'subscribed',
        id: (body[0] << 8) | body[1],
        accepted: body.subarray(2).every((code) => code === GRANTED)
      }
    case UNSUBSCRIBE_ANSWER:
      return body.length === 2 ? { kind: 'other' } : null
    case PING_ANSWER:
      return body.length === 0 ? { kind: 'other' } : null
    default:
      return null
  }
}

/** The length field after a packet's first byte: null while incomplete, NaN when malformed. */
function readLength(bytes: Uint8Array): { length: number; bodyAt: number } | null {
  let length = 0
  for (let index = 0; index < MAX_LENGTH_BYTES; index++) {
    const at = 1 + index
    if (at >= bytes.length) return null
    length += (bytes[at] & 0x7f) * 128 ** index
    if (!(bytes[at] & 0x80)) return { length, bodyAt: at + 1 }
  }
  return { length: Number.NaN, bodyAt: 0 }
}

function joined(first: Uint8Array, second: Uint8Array): Uint8Array {
  if (first.length === 0) return second
  const bytes = new Uint8Array(first.length + second.length)
  bytes.set(first)
  bytes.set(second, first.length)
  return bytes
}

/**
 * Reads the stream of packets a broker sends, wherever it cuts them. `push` returns the packets
 * completed by `bytes`, or null when the stream is not MQTT and the connection has to go. Packets
 * over `maxPacketBytes` are passed over without being kept.
 */
export function createPacketReader(maxPacketBytes: number) {
  let waiting: Uint8Array = new Uint8Array()
  let skipping = 0

  return {
    push(bytes: Uint8Array): MqttPacket[] | null {
      const packets: MqttPacket[] = []
      const skipped = Math.min(skipping, bytes.length)
      skipping -= skipped
      waiting = joined(waiting, bytes.subarray(skipped))
      while (waiting.length > 0) {
        if ((waiting[0] & ~PUBLISH_FLAGS) !== PUBLISH && !ANSWERS.has(waiting[0])) return null
        const field = readLength(waiting)
        if (!field) break
        const { length, bodyAt } = field
        if (!(length <= MAX_PACKET_BYTES)) return null
        const end = bodyAt + length
        if (length > maxPacketBytes) {
          skipping = Math.max(0, end - waiting.length)
          waiting = waiting.subarray(Math.min(end, waiting.length))
          continue
        }
        if (waiting.length < end) break
        const read = readPacket(waiting[0], waiting.subarray(bodyAt, end))
        if (!read) return null
        packets.push(read)
        waiting = waiting.subarray(end)
      }
      // What is left may be a view of a much larger message.
      waiting = waiting.slice()
      return packets
    }
  }
}
