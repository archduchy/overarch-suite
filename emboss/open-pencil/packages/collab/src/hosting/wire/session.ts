import { concatBytes } from '@noble/hashes/utils.js'

import { sleep } from '@open-pencil/std/timing'

import { MAX_LINK_CHUNK_BYTES, type PeerLink } from '../connection'
import type { Allowance } from './limits'
import type { Pool } from './pool'

/** What one chunk on a link is. */
const FRAME = {
  /** A whole message, sent ahead of longer ones that wait. */
  whole: 0,
  part: 1,
  lastPart: 2,
  /** Nothing but a sign of life. */
  alive: 3
} as const
/** How much is handed to a link at once, so a sign of life never waits behind a whole image. */
const HIGH_WATER_BYTES = 1024 * 1024
const PART_BYTES = MAX_LINK_CHUNK_BYTES - 1
/** What a message takes in memory beside its bytes, so that many small ones count too. */
const MESSAGE_BYTES = 256
/** Signs of life per time without one after which a link counts as gone. */
const SIGNS_PER_SILENCE = 3
/** How often a session that is ending looks whether the other side has closed. */
const FLUSH_CHECK_MS = 20
/** How many turns of what a message sets off count as its own, as one often sets off the next. */
const FOLLOWING_TURNS = 5

export type SessionEnd =
  /** The link closed, or nothing came over it for too long. */
  | 'gone'
  /** The other side sent more than it may. */
  | 'limits'

export interface LinkSessionOptions {
  link: PeerLink
  silentMs: number
  /** The most one message from the other side may hold, and how much it may send. */
  maxMessageBytes: number
  incoming?: { bytes: Allowance; messages: Allowance }
  /**
   * The time this side spends on what the other sends, in milliseconds. While it is used up, what
   * arrives waits its turn, up to `maxWaitingBytes` of it.
   */
  work?: () => Allowance | null
  maxWaitingBytes?: number
  /** How much this side may send; without it, as much as the link takes. */
  outgoing?: { bytes: Allowance; messages: Allowance }
  /** What may wait to be sent before the link is given up; without it, any amount. */
  maxQueuedBytes?: number
  /** What all sessions may hold together of what arrived and of what is to be sent. */
  arriving?: Pool
  leaving?: Pool
  onMessage: (message: Uint8Array) => void
  /** Calls back once when the other side is gone; not after `close` or `finish`. */
  onEnd: (end: SessionEnd) => void
}

/** Whole messages over a link: cut into chunks, paced, and watched for signs of life. */
export interface LinkSession {
  readonly link: PeerLink
  /** Sends a message after those before it, and tells once the link has taken all of it. */
  send(message: Uint8Array, onSent?: () => void): void
  /**
   * Sends a short message ahead of the longer ones that wait. One waiting under the same `latest`
   * is replaced, as only the last of them matters.
   */
  sendAhead(message: Uint8Array, latest?: string): void
  setMaxMessageBytes(bytes: number): void
  close(): void
  /** Sends a last message, drops the rest, and closes once the other side has or after `maxMs`. */
  finish(message: Uint8Array, maxMs: number): Promise<void>
}

type Ahead = { message: Uint8Array; latest: string | undefined }
type Queued = { message: Uint8Array; onSent: (() => void) | undefined }

function frame(kind: number, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(data.length + 1)
  chunk[0] = kind
  chunk.set(data, 1)
  return chunk
}

export function openLinkSession(options: LinkSessionOptions): LinkSession {
  const {
    link,
    silentMs,
    incoming,
    outgoing,
    work,
    maxWaitingBytes = Infinity,
    maxQueuedBytes = Infinity,
    arriving,
    leaving,
    onMessage,
    onEnd
  } = options
  let { maxMessageBytes } = options
  const ahead: Ahead[] = []
  const queue: Queued[] = []
  /** What waits to be sent, ahead of others or not. */
  let queuedBytes = 0
  /** How far into the first queued message sending has come. */
  let sentOfFirst = 0
  let parts: Uint8Array[] = []
  let partBytes = 0
  /** What arrived and waits its turn. */
  const arrived: Uint8Array[] = []
  let arrivedBytes = 0
  let turn: ReturnType<typeof setTimeout> | undefined
  /** Whether the link is gone, and the session with it once what arrived has had its turn. */
  let ending = false
  let heardAt = Date.now()
  let spokeAt = Date.now()
  let paced: ReturnType<typeof setTimeout> | undefined
  let open = true
  const holder = { giveUp: () => end('gone') }

  /** Counts what waits to be sent; whether the link is still there after that. */
  function hold(bytes: number): boolean {
    queuedBytes += bytes
    if (queuedBytes > maxQueuedBytes) end('gone')
    else leaving?.hold(holder, queuedBytes)
    return open
  }

  /** The same for what arrived, whole or in part. */
  function keep(): boolean {
    arriving?.hold(holder, arrivedBytes + partBytes)
    return open
  }

  function stop(): boolean {
    if (!open) return false
    open = false
    clearInterval(life)
    clearTimeout(paced)
    clearTimeout(turn)
    arrived.length = 0
    ahead.length = 0
    queue.length = 0
    parts = []
    arriving?.hold(holder, 0)
    leaving?.hold(holder, 0)
    return true
  }

  function end(reason: SessionEnd) {
    if (!stop()) return
    link.close()
    onEnd(reason)
  }

  /** The link is gone; what came over it still counts. */
  function lost() {
    if (arrived.length === 0) end('gone')
    else ending = true
  }

  /** Whether `bytes` may be sent now; otherwise sending goes on when they may. */
  function mayGo(bytes: number, startsMessage: boolean): boolean {
    if (!outgoing) return true
    const wait = Math.max(
      outgoing.bytes.waitMs(bytes),
      startsMessage ? outgoing.messages.waitMs() : 0
    )
    if (wait > 0) {
      clearTimeout(paced)
      paced = setTimeout(pump, wait)
      return false
    }
    outgoing.bytes.take(bytes)
    if (startsMessage) outgoing.messages.take()
    return true
  }

  function put(kind: number, data: Uint8Array) {
    spokeAt = Date.now()
    link.send(frame(kind, data))
  }

  const isOpen = () => open

  /** Counts the time for what this app does right after a message, once it is done with it. */
  function countFollowing(time: Allowance) {
    const startedAt = performance.now()
    let turns = FOLLOWING_TURNS
    const wait = () => {
      if (turns-- > 0) queueMicrotask(wait)
      else time.spend(performance.now() - startedAt)
    }
    wait()
  }

  /** Hands on what arrived, in order, as far as the time for it goes. */
  function read() {
    clearTimeout(turn)
    turn = undefined
    let last: Allowance | null = null
    for (let message = arrived.at(0); message && isOpen(); message = arrived.at(0)) {
      const time = work?.() ?? null
      const wait = time?.waitMs(0) ?? 0
      if (wait > 0) {
        turn = setTimeout(read, wait)
        break
      }
      last = time
      arrived.shift()
      arrivedBytes -= message.length + MESSAGE_BYTES
      keep()
      const startedAt = performance.now()
      let isRead = false
      try {
        onMessage(message)
        isRead = true
      } finally {
        time?.spend(performance.now() - startedAt)
        // What follows a message that could not be handled still gets its turn.
        if (!isRead && isOpen()) turn = setTimeout(read)
      }
    }
    if (last) countFollowing(last)
    if (ending && arrived.length === 0) end('gone')
  }

  function pump() {
    while (isOpen() && link.waiting() < HIGH_WATER_BYTES) {
      const urgent = ahead.at(0)
      if (urgent) {
        if (!mayGo(urgent.message.length, true)) return
        ahead.shift()
        hold(-urgent.message.length - MESSAGE_BYTES)
        put(FRAME.whole, urgent.message)
        continue
      }
      const first = queue.at(0)
      if (!first) return
      const { message } = first
      const part = message.subarray(sentOfFirst, sentOfFirst + PART_BYTES)
      if (!mayGo(part.length, sentOfFirst === 0)) return
      const last = sentOfFirst + part.length >= message.length
      sentOfFirst = last ? 0 : sentOfFirst + part.length
      if (last) {
        queue.shift()
        hold(-message.length - MESSAGE_BYTES)
      }
      put(last ? FRAME.lastPart : FRAME.part, part)
      if (last) first.onSent?.()
    }
  }

  function send(message: Uint8Array, onSent?: () => void) {
    if (!open || !hold(message.length + MESSAGE_BYTES)) return
    queue.push({ message, onSent })
    pump()
  }

  function deliver(message: Uint8Array) {
    arrivedBytes += message.length + MESSAGE_BYTES
    if ((incoming && !incoming.messages.take()) || arrivedBytes > maxWaitingBytes) {
      end('limits')
      return
    }
    if (!keep()) return
    arrived.push(message)
    if (turn === undefined) read()
  }

  function take(chunk: Uint8Array) {
    if (!open) return
    heardAt = Date.now()
    excused = false
    if (incoming && !incoming.bytes.take(chunk.length)) {
      end('limits')
      return
    }
    const kind = chunk.at(0)
    const data = chunk.subarray(1)
    if (kind === FRAME.alive) return
    if (kind === FRAME.whole) {
      if (data.length > maxMessageBytes) end('limits')
      else deliver(data)
      return
    }
    if (kind !== FRAME.part && kind !== FRAME.lastPart) return
    partBytes += data.length
    // Only the last part may be short, so a message cannot arrive as millions of tiny ones.
    if (partBytes > maxMessageBytes || (kind === FRAME.part && data.length !== PART_BYTES)) {
      end('limits')
      return
    }
    parts.push(data)
    if (kind === FRAME.part) {
      keep()
      return
    }
    const message = parts.length === 1 ? data : concatBytes(...parts)
    parts = []
    partBytes = 0
    deliver(message)
  }

  const lifeMs = Math.ceil(silentMs / (SIGNS_PER_SILENCE * 2))
  let lookedAt = Date.now()
  /** Whether a silence was put down to this side since the other was last heard. */
  let excused = false
  const life = setInterval(() => {
    const now = Date.now()
    // Busy with something long, this side heard nothing either: what was said meanwhile is still
    // on its way in, and counts if it comes by the next look.
    const wasBusy = now - lookedAt > lifeMs * 2
    lookedAt = now
    if (ending) return
    if (now - heardAt > silentMs) {
      if (excused || !wasBusy) {
        lost()
        return
      }
      excused = true
    }
    if (now - spokeAt >= silentMs / SIGNS_PER_SILENCE) put(FRAME.alive, new Uint8Array())
  }, lifeMs)
  link.onDrain(pump)
  link.onClose(lost)
  link.onMessage(take)

  return {
    link,
    send,
    sendAhead(message, latest) {
      if (!open) return
      if (message.length > PART_BYTES) {
        send(message)
        return
      }
      const waiting = latest === undefined ? undefined : ahead.find((one) => one.latest === latest)
      if (waiting) {
        if (!hold(message.length - waiting.message.length)) return
        waiting.message = message
      } else {
        if (!hold(message.length + MESSAGE_BYTES)) return
        ahead.push({ message, latest })
      }
      pump()
    },
    setMaxMessageBytes(bytes) {
      maxMessageBytes = bytes
    },
    close() {
      if (stop()) link.close()
    },
    async finish(message, maxMs) {
      if (!stop()) return
      link.send(frame(FRAME.whole, message))
      const until = Date.now() + maxMs
      const gone = { closed: false }
      link.onClose(() => {
        gone.closed = true
      })
      // Closing could overtake what the network still carries, so the other side closes first.
      while (!gone.closed && Date.now() < until) await sleep(FLUSH_CHECK_MS)
      link.close()
    }
  }
}
