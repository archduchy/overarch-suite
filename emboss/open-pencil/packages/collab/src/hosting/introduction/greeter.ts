import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import type * as v from 'valibot'

import type { Introducer, PeerLink, PeerLinks, PendingLink } from '../connection'
import { screenDescription } from '../description'
import { HOSTING_PROTOCOL } from '../link'
import type { HostingTiming } from '../types'
import { createAllowance, HOST_LIMITS } from '../wire/limits'
import { packMessage, unpackMessage } from '../wire/pack'
import type { HostIdentity, HostStatement } from './identity'
import { ANSWER_PURPOSE, MAX_INTRODUCTION_BYTES, OFFER_PURPOSE, type Refusal } from './messages'
import { guestMessageSchema } from './schema'
import { createKeyExchange, type KeyExchange, type SealedChannel } from './seal'

type GuestMessage = v.InferOutput<typeof guestMessageSchema>
type Offer = Extract<GuestMessage, { type: 'offer' }>

/** One guest's try to connect, kept so a repeated message gets the same answer again. */
interface Introduction {
  readonly id: Uint8Array
  /** Null when the guest was refused. */
  exchange: KeyExchange | null
  reply: Uint8Array | null
  answer: Uint8Array | null
  /** Whether an offer has been taken; each key is good for one. */
  used: boolean
  pending: PendingLink | null
  timer: ReturnType<typeof setTimeout>
}

export interface GreeterOptions {
  channel: SealedChannel
  introducer: Introducer
  identity: HostIdentity
  links: PeerLinks
  /** Whether a guest that asks at this link is taken now. */
  welcome: () => 'here' | Refusal
  /** The connections being made for all of a host's links, which share one limit. */
  connecting: Set<object>
  onLink: (link: PeerLink) => void
  timing: HostingTiming
  report: (message: string, error: unknown) => void
}

/** Answers everyone who asks for the host at one link until closed. */
export function greetGuests({
  channel,
  introducer,
  identity,
  links,
  welcome,
  connecting,
  onLink,
  timing,
  report
}: GreeterOptions): { close: () => void } {
  const introductions = new Map<string, Introduction>()
  /** Whatever comes under the topic, which anyone who sees the service's traffic can write to. */
  const arrivals = createAllowance(HOST_LIMITS.burstArrivals, HOST_LIMITS.arrivalsPerSecond)
  /** What someone who holds the link sent. */
  const knocks = createAllowance(HOST_LIMITS.burstKnocks, HOST_LIMITS.knocksPerSecond)
  let closed = false
  const isClosed = () => closed

  function forget(key: string) {
    const introduction = introductions.get(key)
    if (!introduction) return
    introductions.delete(key)
    clearTimeout(introduction.timer)
    connecting.delete(introduction)
    introduction.pending?.close()
  }

  /** Makes room for another try by forgetting the oldest one nothing came of. */
  function makeRoom(): boolean {
    if (introductions.size < HOST_LIMITS.introductions) return true
    for (const [key, introduction] of introductions) {
      if (introduction.used) continue
      forget(key)
      return true
    }
    return false
  }

  async function state(statement: HostStatement): Promise<Uint8Array> {
    const message = packMessage({
      about: statement.about,
      introduction: statement.introduction,
      body: statement.body,
      publicKey: identity.publicKey,
      signature: await identity.sign(statement)
    })
    return channel.seal('to-guest', message)
  }

  const say = (sealed: Uint8Array | null) => {
    if (sealed && !isClosed()) introducer.publish(channel.topic('to-guest'), sealed)
  }

  async function takeKnock(id: Uint8Array, version: number) {
    const key = bytesToHex(id)
    const known = introductions.get(key)
    if (known) {
      say(known.reply)
      return
    }
    if (!makeRoom()) return
    const introduction: Introduction = {
      id,
      exchange: null,
      reply: null,
      answer: null,
      used: false,
      pending: null,
      timer: setTimeout(() => forget(key), timing.connectMs)
    }
    introductions.set(key, introduction)
    const stand = version === HOSTING_PROTOCOL ? welcome() : 'version'
    if (stand === 'here') introduction.exchange = await createKeyExchange()
    const { exchange } = introduction
    const body = packMessage(
      exchange
        ? { kind: 'here', publicKey: exchange.publicKey }
        : { kind: 'refused', reason: stand }
    )
    introduction.reply = await state({
      about: 'reply',
      introduction: id,
      answers: new Uint8Array(),
      body
    })
    say(introduction.reply)
  }

  async function connect(introduction: Introduction, message: Offer) {
    const sealer = await introduction.exchange?.agree(message.publicKey, introduction.id)
    const offer = await sealer?.open(OFFER_PURPOSE, message.offer)
    const description = offer ? screenDescription(new TextDecoder().decode(offer)) : null
    if (!sealer || !offer || description === null || isClosed()) return
    const pending = await links.answer(description)
    introduction.pending = pending
    if (isClosed() || !introductions.has(bytesToHex(introduction.id))) {
      pending.close()
      return
    }
    introduction.answer = await state({
      about: 'answer',
      introduction: introduction.id,
      answers: sha256(offer),
      body: await sealer.seal(ANSWER_PURPOSE, utf8ToBytes(pending.description))
    })
    say(introduction.answer)
    const link = await pending.opened
    introduction.pending = null
    if (isClosed()) link.close()
    else onLink(link)
  }

  async function takeOffer(message: Offer) {
    const key = bytesToHex(message.introduction)
    const introduction = introductions.get(key)
    if (!introduction?.exchange) return
    if (introduction.used) {
      say(introduction.answer)
      return
    }
    if (connecting.size >= HOST_LIMITS.connecting) return
    introduction.used = true
    connecting.add(introduction)
    clearTimeout(introduction.timer)
    introduction.timer = setTimeout(() => forget(key), timing.connectMs)
    try {
      await connect(introduction, message)
    } finally {
      forget(key)
    }
  }

  async function take(sealed: Uint8Array) {
    if (isClosed() || sealed.length > MAX_INTRODUCTION_BYTES || !arrivals.take()) return
    const opened = await channel.open('to-host', sealed)
    if (!opened || isClosed() || !knocks.take()) return
    const message = unpackMessage(guestMessageSchema, opened)
    if (!message) return
    if (message.type === 'knock') await takeKnock(message.introduction, message.version)
    else await takeOffer(message)
  }

  const unsubscribe = introducer.subscribe(channel.topic('to-host'), (sealed) => {
    // A connection that could not be made is the guest's to try again.
    take(sealed).catch((error: unknown) => {
      if (!isClosed()) report('Connecting a guest failed', error)
    })
  })

  return {
    close() {
      closed = true
      unsubscribe()
      for (const key of Array.from(introductions.keys())) forget(key)
    }
  }
}
