import { uniq } from 'es-toolkit'
import { WebSocketServer, type WebSocket } from 'ws'

/** What a broker was sent, as far as hosting uses MQTT. */
export type BrokerMessage = { topic: string; payload: Uint8Array; retained: boolean }

/** A small MQTT broker on this device, which introduces hosts and guests in tests. */
export interface TestBroker {
  url: string
  /** Every message published to it, in order. */
  readonly published: readonly BrokerMessage[]
  /** The topics followed now. */
  followed(): string[]
  /** How many connections were ever made to it. */
  connections(): number
  /** Drops everyone and takes nobody until `resume`. */
  pause(): void
  resume(): void
  /** Sends raw bytes to everyone connected. */
  send(bytes: Uint8Array): void
  close(): Promise<void>
}

const CONNECT = 0x10
const PUBLISH = 0x30
const SUBSCRIBE = 0x82
const UNSUBSCRIBE = 0xa2
const PING = 0xc0
const DISCONNECT = 0xe0

/** Skips a packet's length field, whose last byte has no high bit. */
function bodyOf(packet: Uint8Array): Uint8Array {
  let at = 1
  while (packet[at] & 0x80) at++
  return packet.subarray(at + 1)
}

function readText(body: Uint8Array, at: number): { value: string; end: number } {
  const end = at + 2 + ((body[at] << 8) | body[at + 1])
  return { value: new TextDecoder().decode(body.subarray(at + 2, end)), end }
}

export interface TestBrokerOptions {
  /** Turns down every subscription. */
  refuseTopics?: boolean
  /** Sends each packet one byte at a time. */
  trickle?: boolean
}

export async function startBroker(options: TestBrokerOptions = {}): Promise<TestBroker> {
  const clients = new Map<WebSocket, Set<string>>()
  const published: BrokerMessage[] = []
  let connections = 0
  let paused = false
  const server = new WebSocketServer({
    host: '127.0.0.1',
    port: 0,
    handleProtocols: (protocols) => (protocols.has('mqtt') ? 'mqtt' : false)
  })

  function send(socket: WebSocket, bytes: Uint8Array) {
    if (socket.readyState !== socket.OPEN) return
    if (options.trickle) for (const byte of bytes) socket.send(new Uint8Array([byte]))
    else socket.send(bytes)
  }

  function receive(socket: WebSocket, topics: Set<string>, packet: Uint8Array) {
    const body = bodyOf(packet)
    switch (packet[0]) {
      case CONNECT:
        send(socket, new Uint8Array([0x20, 2, 0, 0]))
        return
      case SUBSCRIBE: {
        const codes: number[] = []
        for (let at = 2; at < body.length;) {
          const { value, end } = readText(body, at)
          if (!options.refuseTopics) topics.add(value)
          codes.push(options.refuseTopics ? 0x80 : 0)
          at = end + 1
        }
        send(socket, new Uint8Array([0x90, 2 + codes.length, body[0], body[1], ...codes]))
        return
      }
      case UNSUBSCRIBE:
        topics.delete(readText(body, 2).value)
        send(socket, new Uint8Array([0xb0, 2, body[0], body[1]]))
        return
      case PING:
        send(socket, new Uint8Array([0xd0, 0]))
        return
      case DISCONNECT:
        socket.close()
        return
      default: {
        if ((packet[0] & 0xf0) !== PUBLISH) throw new Error(`Unexpected packet ${packet[0]}`)
        const { value: topic, end } = readText(body, 0)
        published.push({ topic, payload: body.slice(end), retained: (packet[0] & 1) === 1 })
        for (const [client, followed] of clients) if (followed.has(topic)) send(client, packet)
      }
    }
  }

  server.on('connection', (socket) => {
    connections++
    if (paused) {
      socket.terminate()
      return
    }
    const topics = new Set<string>()
    clients.set(socket, topics)
    socket.on('message', (data) => {
      if (!paused && Buffer.isBuffer(data)) receive(socket, topics, new Uint8Array(data))
    })
    socket.on('close', () => clients.delete(socket))
  })
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve())
    server.once('error', reject)
  })
  const address = server.address()
  if (typeof address === 'string' || address === null) throw new Error('Test broker unavailable')

  function dropAll() {
    for (const socket of clients.keys()) socket.terminate()
    clients.clear()
  }

  return {
    url: `ws://127.0.0.1:${address.port}/mqtt`,
    published,
    followed: () => uniq([...clients.values()].flatMap((topics) => [...topics])),
    connections: () => connections,
    pause() {
      paused = true
      dropAll()
    },
    resume() {
      paused = false
    },
    send(bytes) {
      for (const socket of clients.keys()) send(socket, bytes)
    },
    async close() {
      dropAll()
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
      })
    }
  }
}
