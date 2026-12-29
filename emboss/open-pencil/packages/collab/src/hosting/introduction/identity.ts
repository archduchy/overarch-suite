import { sha256 } from '@noble/hashes/sha2.js'

import { packMessage } from '../wire/pack'
import { ownedBytes } from './seal'

const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const
const SIGNING = { name: 'ECDSA', hash: 'SHA-256' } as const
/** Part of everything the host signs, so a signature made for a board means nothing elsewhere. */
const CONTEXT = 'emboss board host 1'

/** What the host says, which guest's introduction it answers, and what of the guest's it answers. */
export interface HostStatement {
  readonly about: 'reply' | 'answer'
  readonly introduction: Uint8Array
  readonly answers: Uint8Array
  readonly body: Uint8Array
}

/** The key a host proves itself with: made anew each time a board is hosted, and never stored. */
export interface HostIdentity {
  readonly publicKey: Uint8Array
  readonly keyHash: Uint8Array
  sign(statement: HostStatement): Promise<Uint8Array>
}

function signedBytes({ about, introduction, answers, body }: HostStatement) {
  return ownedBytes(packMessage([CONTEXT, about, introduction, answers, body]))
}

export async function createHostIdentity(): Promise<HostIdentity> {
  const pair = await crypto.subtle.generateKey(ALGORITHM, false, ['sign', 'verify'])
  const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  return {
    publicKey,
    keyHash: sha256(publicKey),
    sign: async (statement) =>
      new Uint8Array(await crypto.subtle.sign(SIGNING, pair.privateKey, signedBytes(statement)))
  }
}

export function sameBytes(first: Uint8Array, second: Uint8Array): boolean {
  return first.length === second.length && first.every((byte, index) => byte === second[index])
}

/** Whether `statement` was signed by the key whose hash the board's link holds. */
export async function isSignedByHost(
  statement: HostStatement,
  signature: Uint8Array,
  publicKey: Uint8Array,
  keyHash: Uint8Array
): Promise<boolean> {
  if (!sameBytes(sha256(publicKey), keyHash)) return false
  try {
    const key = await crypto.subtle.importKey('raw', ownedBytes(publicKey), ALGORITHM, false, [
      'verify'
    ])
    return await crypto.subtle.verify(SIGNING, key, ownedBytes(signature), signedBytes(statement))
  } catch {
    return false
  }
}
