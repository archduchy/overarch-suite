import { randomHex } from '@open-pencil/std/random'
import { BACKOFF, DEADLINE_MS, SECOND_MS, backoffDelay } from '@open-pencil/std/timing'

import {
  connectPacket,
  createPacketReader,
  DISCONNECT,
  PING,
  publishPacket,
  subscribePacket,
  unsubscribePacket,
  type MqttPacket
} from './packet'

/**
 * How often a quiet connection is checked. Windows in the back run timers once a minute at most,
 * so the broker is told to allow for more than that.
 */
const CHECK_MS = 30 * SECOND_MS
const KEEP_ALIVE_SECONDS = 150
/** Written as twenty characters; brokers must take IDs of up to 23. */
const CLIENT_ID_BYTES = 10
const MAX_PACKET_ID = 0xffff

export interface MqttClientOptions {
  url: string
  /** Every topic followed now, asked for again after each reconnect. */
  topics: () => readonly string[]
  /** The largest packet read; larger ones are passed over. */
  maxPacketBytes: number
  onMessage: (topic: string, payload: Uint8Array) => void
  /** `ready` may have changed. */
  onChange: () => void
}

/** One broker, connected to until `close`. */
export interface MqttClient {
  /** Whether the broker is connected and has confirmed every topic. */
  ready(): boolean
  /** Does nothing while the broker is not connected. */
  publish(topic: string, payload: Uint8Array): void
  subscribe(topic: string): void
  unsubscribe(topic: string): void
  close(): void
}

/** Connects to an MQTT 3.1.1 broker over WebSocket, and again with growing pauses when it drops. */
export function createMqttClient({
  url,
  topics,
  maxPacketBytes,
  onMessage,
  onChange
}: MqttClientOptions): MqttClient {
  let socket: WebSocket | null = null
  let accepted = false
  let closed = false
  let failures = 0
  let packetId = 0
  let retry: ReturnType<typeof setTimeout> | undefined
  let check: ReturnType<typeof setTimeout> | undefined
  /** Subscriptions the broker has not confirmed yet. */
  const unconfirmed = new Set<number>()

  function nextId(): number {
    packetId = (packetId % MAX_PACKET_ID) + 1
    return packetId
  }

  function send(bytes: Uint8Array) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(new Uint8Array(bytes))
  }

  function follow(followed: readonly string[]) {
    if (followed.length === 0) return
    const id = nextId()
    unconfirmed.add(id)
    send(subscribePacket(id, followed))
  }

  /** Lets go of the connection and, unless closed, plans the next one. */
  function drop() {
    const dropped = socket
    if (!dropped) return
    socket = null
    accepted = false
    unconfirmed.clear()
    clearTimeout(check)
    dropped.close()
    if (!closed) retry = setTimeout(open, backoffDelay(failures++, BACKOFF.reconnect))
    onChange()
  }

  /** Asks for a sign of life, and drops the connection when no answer came by the next check. */
  function watchQuiet() {
    let heard = true
    let asked: readonly number[] = []
    const run = () => {
      if (!heard || asked.some((id) => unconfirmed.has(id))) {
        drop()
        return
      }
      heard = false
      asked = [...unconfirmed]
      send(PING)
      check = setTimeout(run, CHECK_MS)
    }
    check = setTimeout(run, CHECK_MS)
    return () => {
      heard = true
    }
  }

  function open() {
    const current = new WebSocket(url, 'mqtt')
    socket = current
    current.binaryType = 'arraybuffer'
    const reader = createPacketReader(maxPacketBytes)
    let hear: () => void = () => undefined

    function receive(packet: MqttPacket) {
      if (packet.kind === 'connected') {
        if (!packet.accepted || accepted) {
          drop()
          return
        }
        clearTimeout(check)
        hear = watchQuiet()
        accepted = true
        follow(topics())
      } else if (!accepted) {
        drop()
        return
      } else if (packet.kind === 'subscribed') {
        unconfirmed.delete(packet.id)
        if (!packet.accepted) {
          drop()
          return
        }
      } else if (packet.kind === 'message') {
        onMessage(packet.topic, packet.payload)
        return
      }
      // A broker that takes a connection and drops it again is still one to go easy on.
      if (unconfirmed.size === 0) failures = 0
      onChange()
    }

    current.addEventListener('open', () => {
      if (socket !== current) return
      send(connectPacket(randomHex(CLIENT_ID_BYTES), KEEP_ALIVE_SECONDS))
    })
    current.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
      if (socket !== current) return
      const packets = data instanceof ArrayBuffer ? reader.push(new Uint8Array(data)) : null
      if (!packets) {
        drop()
        return
      }
      hear()
      for (const packet of packets) {
        if (socket !== current) return
        receive(packet)
      }
    })
    // A connection that fails closes as well.
    current.addEventListener('close', () => {
      if (socket === current) drop()
    })
    check = setTimeout(drop, DEADLINE_MS.request)
  }

  open()

  return {
    ready: () => accepted && unconfirmed.size === 0,
    publish(topic, payload) {
      if (accepted) send(publishPacket(topic, payload))
    },
    subscribe(topic) {
      if (accepted) follow([topic])
    },
    unsubscribe(topic) {
      if (accepted) send(unsubscribePacket(nextId(), topic))
    },
    close() {
      closed = true
      clearTimeout(retry)
      if (accepted) send(DISCONNECT)
      drop()
    }
  }
}
