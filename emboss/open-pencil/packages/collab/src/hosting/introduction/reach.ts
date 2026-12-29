import { sha256 } from '@noble/hashes/sha2.js'
import { utf8ToBytes } from '@noble/hashes/utils.js'

import { createDeferred } from '@open-pencil/std/async'
import { isAbortError } from '@open-pencil/std/errors'
import { anySignal, untilAborted } from '@open-pencil/std/timing'

import type { Introducer, OfferedLink, PeerLink, PeerLinks } from '../connection'
import { screenDescription } from '../description'
import { HOSTING_PROTOCOL } from '../link'
import type { HostingTiming } from '../types'
import { packMessage, unpackMessage } from '../wire/pack'
import { isSignedByHost, sameBytes } from './identity'
import {
  ANSWER_PURPOSE,
  INTRODUCTION_ID_BYTES,
  MAX_INTRODUCTION_BYTES,
  OFFER_PURPOSE,
  type Refusal
} from './messages'
import { hostMessageSchema, replySchema } from './schema'
import { createKeyExchange, type SealedChannel } from './seal'

export type Reached =
  | { readonly kind: 'link'; readonly link: PeerLink }
  | { readonly kind: 'refused'; readonly reason: Refusal }
  /** The host answered, but the two could not connect. */
  | { readonly kind: 'no-connection' }

export interface ReachOptions {
  channel: SealedChannel
  introducer: Introducer
  links: PeerLinks
  /** From the board's link: what the host's key has to be. */
  hostKeyHash: Uint8Array
  /** Calls back when the host has answered, and with false when a try after that came to nothing. */
  onAnswered: (answered: boolean) => void
  timing: HostingTiming
  signal: AbortSignal
}

/**
 * Publishes `message` now, again whenever the service comes back, and in between at growing
 * intervals, since the service may lose it; returns the stop.
 */
function repeat(
  introducer: Introducer,
  topic: string,
  message: Uint8Array,
  { knockMs, knockMaxMs }: HostingTiming
): () => void {
  let wait = knockMs
  let timer: ReturnType<typeof setTimeout> | undefined
  const send = () => {
    clearTimeout(timer)
    introducer.publish(topic, message)
    timer = setTimeout(send, wait)
    wait = Math.min(knockMaxMs, wait * 2)
  }
  const unfollow = introducer.onChange(() => {
    if (!introducer.connected()) return
    wait = knockMs
    send()
  })
  send()
  return () => {
    clearTimeout(timer)
    unfollow()
  }
}

type Statement = { about: 'reply' | 'answer'; body: Uint8Array }

/** One try: knocks until the host answers, then offers a connection and waits for it to open. */
async function tryOnce({
  channel,
  introducer,
  links,
  hostKeyHash,
  onAnswered,
  timing,
  signal
}: ReachOptions): Promise<Reached | null> {
  const introduction = crypto.getRandomValues(new Uint8Array(INTRODUCTION_ID_BYTES))
  const reply = createDeferred<Uint8Array>()
  const answer = createDeferred<Uint8Array>()
  /** What the host's answer has to be about: the offer this guest made and nobody else's. */
  let offered: Uint8Array | null = null
  let stopRepeating: () => void = () => undefined
  let offer: OfferedLink | null = null
  let kept = false

  async function take(sealed: Uint8Array): Promise<Statement | null> {
    if (sealed.length > MAX_INTRODUCTION_BYTES) return null
    const opened = await channel.open('to-guest', sealed)
    const message = opened && unpackMessage(hostMessageSchema, opened)
    if (!message || !sameBytes(message.introduction, introduction)) return null
    if (message.about === 'answer' && !offered) return null
    const statement = {
      about: message.about,
      introduction,
      answers: message.about === 'answer' && offered ? sha256(offered) : new Uint8Array(),
      body: message.body
    }
    const { signature, publicKey } = message
    return (await isSignedByHost(statement, signature, publicKey, hostKeyHash)) ? statement : null
  }

  const unsubscribe = introducer.subscribe(channel.topic('to-guest'), (sealed) => {
    void take(sealed).then((statement) => {
      if (statement) (statement.about === 'reply' ? reply : answer).resolve(statement.body)
      return undefined
    })
  })
  const send = async (message: Uint8Array) => {
    const sealed = await channel.seal('to-host', message)
    signal.throwIfAborted()
    stopRepeating()
    stopRepeating = repeat(introducer, channel.topic('to-host'), sealed, timing)
  }

  try {
    await send(packMessage({ type: 'knock', version: HOSTING_PROTOCOL, introduction }))
    const said = unpackMessage(replySchema, await untilAborted(reply.promise, signal))
    stopRepeating()
    if (!said) return { kind: 'refused', reason: 'version' }
    if (said.kind === 'refused') return said
    onAnswered(true)

    const exchange = await createKeyExchange()
    const sealer = await exchange.agree(said.publicKey, introduction)
    if (!sealer) return { kind: 'refused', reason: 'version' }
    offer = await links.offer()
    signal.throwIfAborted()
    offered = utf8ToBytes(offer.description)
    await send(
      packMessage({
        type: 'offer',
        introduction,
        publicKey: exchange.publicKey,
        offer: await sealer.seal(OFFER_PURPOSE, offered)
      })
    )
    const limit = anySignal([signal, AbortSignal.timeout(timing.connectMs)])
    let sealedAnswer: Uint8Array
    try {
      sealedAnswer = await untilAborted(answer.promise, limit)
    } catch {
      // The host went away between its reply and its answer, or is busy: ask again.
      signal.throwIfAborted()
      onAnswered(false)
      return null
    }
    stopRepeating()
    const description = await sealer.open(ANSWER_PURPOSE, sealedAnswer)
    const screened = description && screenDescription(new TextDecoder().decode(description))
    if (!screened) return { kind: 'no-connection' }
    try {
      await offer.accept(screened)
      const link = await untilAborted(offer.opened, limit)
      kept = true
      return { kind: 'link', link }
    } catch {
      signal.throwIfAborted()
      return { kind: 'no-connection' }
    }
  } finally {
    stopRepeating()
    unsubscribe()
    if (offer && !kept) {
      // It may have opened just as the search ended.
      void offer.opened.then((link) => link.close()).catch(() => undefined)
      offer.close()
    }
  }
}

/** Asks for the host until it answers; null once `signal` has ended the search. */
export async function reachHost(options: ReachOptions): Promise<Reached | null> {
  try {
    for (;;) {
      const reached = await tryOnce(options)
      if (reached) return reached
    }
  } catch (error) {
    if (options.signal.aborted || isAbortError(error)) return null
    throw error
  }
}
