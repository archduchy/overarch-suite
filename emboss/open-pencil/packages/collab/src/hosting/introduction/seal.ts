import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

const TOPIC_BYTES = 20
const KEY_BYTES = 32
const IV_BYTES = 12
const EXCHANGE = { name: 'ECDH', namedCurve: 'P-256' } as const
const SHARED_BITS = 256

/** Seals and opens bytes with one key. `purpose` is bound in: a seal made for one never opens as another. */
export interface Sealer {
  seal(purpose: string, message: Uint8Array): Promise<Uint8Array>
  /** The message, or null for bytes this key did not seal for that purpose. */
  open(purpose: string, sealed: Uint8Array): Promise<Uint8Array | null>
}

/** Copies bytes into a buffer of their own, as Web Crypto takes them. */
export function ownedBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.length)
  copy.set(bytes)
  return copy
}

async function createSealer(keyBytes: Uint8Array): Promise<Sealer> {
  const key = await crypto.subtle.importKey('raw', ownedBytes(keyBytes), 'AES-GCM', false, [
    'encrypt',
    'decrypt'
  ])
  const bound = (purpose: string) => ownedBytes(utf8ToBytes(purpose))
  return {
    async seal(purpose, message) {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
      const sealed = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: bound(purpose) },
        key,
        ownedBytes(message)
      )
      const bytes = new Uint8Array(IV_BYTES + sealed.byteLength)
      bytes.set(iv)
      bytes.set(new Uint8Array(sealed), IV_BYTES)
      return bytes
    },
    async open(purpose, sealed) {
      if (sealed.length <= IV_BYTES) return null
      try {
        const message = await crypto.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: ownedBytes(sealed.subarray(0, IV_BYTES)),
            additionalData: bound(purpose)
          },
          key,
          ownedBytes(sealed.subarray(IV_BYTES))
        )
        return new Uint8Array(message)
      } catch {
        return null
      }
    }
  }
}

/** Which way a message travels; one sealed for the host never opens as the host's. */
export type ChannelDirection = 'to-host' | 'to-guest'

/**
 * A pair of topics on the introduction service and the key that seals what is said there. All
 * three come from a secret the service never sees: it carries unreadable bytes under names that
 * say nothing about the board.
 */
export interface SealedChannel {
  topic(direction: ChannelDirection): string
  seal(direction: ChannelDirection, message: Uint8Array): Promise<Uint8Array>
  open(direction: ChannelDirection, sealed: Uint8Array): Promise<Uint8Array | null>
}

export async function openSealedChannel(
  secret: Uint8Array,
  room: Uint8Array
): Promise<SealedChannel> {
  const derive = (label: string, length: number) =>
    hkdf(sha256, secret, room, utf8ToBytes(`emboss board ${label}`), length)
  const topics = {
    'to-host': bytesToHex(derive('topic to-host', TOPIC_BYTES)),
    'to-guest': bytesToHex(derive('topic to-guest', TOPIC_BYTES))
  }
  const sealer = await createSealer(derive('key', KEY_BYTES))
  return {
    topic: (direction) => topics[direction],
    seal: (direction, message) => sealer.seal(topics[direction], message),
    open: (direction, sealed) => sealer.open(topics[direction], sealed)
  }
}

/**
 * One side's part in agreeing on a key for a single introduction, so what two sides tell each
 * other about their networks is unreadable to everyone else who has the link, now or later.
 */
export interface KeyExchange {
  readonly publicKey: Uint8Array
  /** The key both sides arrive at; null for a public key that is not one. */
  agree(otherPublicKey: Uint8Array, introduction: Uint8Array): Promise<Sealer | null>
}

export async function createKeyExchange(): Promise<KeyExchange> {
  const pair = await crypto.subtle.generateKey(EXCHANGE, false, ['deriveBits'])
  return {
    publicKey: new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)),
    async agree(otherPublicKey, introduction) {
      try {
        const other = await crypto.subtle.importKey(
          'raw',
          ownedBytes(otherPublicKey),
          EXCHANGE,
          false,
          []
        )
        const shared = await crypto.subtle.deriveBits(
          { name: 'ECDH', public: other },
          pair.privateKey,
          SHARED_BITS
        )
        const label = utf8ToBytes('emboss board introduction key')
        return await createSealer(
          hkdf(sha256, new Uint8Array(shared), introduction, label, KEY_BYTES)
        )
      } catch {
        return null
      }
    }
  }
}
