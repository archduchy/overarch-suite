import type { Introducer } from '@open-pencil/collab/hosting'

import { createMqttClient, type MqttClient } from './mqtt/client'

/** Says which kind of message a topic carries on a shared broker, and nothing else. */
const TOPIC_PREFIX = 'rendezvous/1/'
/** The largest message hosting sends; anything larger is somebody else's. */
export const MAX_INTRODUCTION_BYTES = 32 * 1024
/** A message with its topic and the packet around it. */
const MAX_PACKET_BYTES = MAX_INTRODUCTION_BYTES + 1024

/**
 * Introduces guests and hosts through public MQTT brokers, all at once so that one being down
 * stops nobody: a message goes to every broker that is up and arrives from any of them, several
 * times if they all work. Connects with the first topic or message, not before.
 */
export function createIntroducer(brokers: readonly string[]): Introducer {
  const topics = new Map<string, Set<(message: Uint8Array) => void>>()
  const followers = new Set<() => void>()
  let clients: MqttClient[] | null = null
  /** How many brokers pass messages on now. */
  let ready = 0
  let closed = false

  function update() {
    const before = ready
    ready = closed ? 0 : (clients ?? []).filter((client) => client.ready()).length
    // Another broker is news too: what was said through the first may not have got through.
    if (ready <= before && ready > 0 === before > 0) return
    for (const follower of Array.from(followers)) follower()
  }

  function deliver(topic: string, message: Uint8Array) {
    if (closed || message.length > MAX_INTRODUCTION_BYTES) return
    for (const handler of Array.from(topics.get(topic) ?? [])) handler(message)
  }

  function reach(): readonly MqttClient[] {
    if (closed) return []
    clients ??= brokers.map((url) =>
      createMqttClient({
        url,
        topics: () => [...topics.keys()],
        maxPacketBytes: MAX_PACKET_BYTES,
        onMessage: deliver,
        onChange: update
      })
    )
    return clients
  }

  return {
    publish(topic, message) {
      if (message.length > MAX_INTRODUCTION_BYTES) return
      for (const client of reach()) client.publish(TOPIC_PREFIX + topic, message)
    },
    subscribe(topic, handler) {
      const name = TOPIC_PREFIX + topic
      const handlers = topics.get(name) ?? new Set()
      const isNew = handlers.size === 0
      handlers.add(handler)
      topics.set(name, handlers)
      const reached = reach()
      if (isNew) for (const client of reached) client.subscribe(name)
      update()
      return () => {
        if (!handlers.delete(handler) || handlers.size > 0) return
        topics.delete(name)
        if (!closed) for (const client of clients ?? []) client.unsubscribe(name)
      }
    },
    connected: () => ready > 0,
    onChange(handler) {
      followers.add(handler)
      return () => followers.delete(handler)
    },
    close() {
      if (closed) return
      closed = true
      topics.clear()
      for (const client of clients ?? []) client.close()
      update()
    }
  }
}
