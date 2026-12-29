import * as buffer from 'lib0/buffer'

/** The version of how host and guest talk. Links and hellos carry it; mismatched ones never meet. */
export const HOSTING_PROTOCOL = 1

export const INVITE_ROOM_BYTES = 16
export const INVITE_SECRET_BYTES = 32
export const HOST_KEY_HASH_BYTES = 32

/**
 * What a board's link says: where to ask for the host, the secret that seals every message on the
 * way there, and the hash of the host's key, so nobody else can answer as the host.
 */
export interface BoardInvite {
  readonly room: Uint8Array
  readonly secret: Uint8Array
  readonly hostKeyHash: Uint8Array
}

/** What a text holds: an invite, one of another app version, a cut or altered one, or none. */
export type FoundInvite =
  | { kind: 'invite'; invite: BoardInvite }
  | { kind: 'other-version'; newer: boolean }
  | { kind: 'damaged' }
  | { kind: 'none' }

/** More than any message around a link; longer text is not searched. */
const MAX_PASTED_LENGTH = 20_000
const LINK_START = 'emboss://join/'
const VERSION_PATTERN = /^emboss:\/\/join\/([1-9]\d{0,3})\//i
/**
 * The whole of a link: the room in the path, and the secret behind `#`, the part of an address
 * that is never sent to a server. Encoded characters right after it mean a damaged link.
 */
const LINK_PATTERN =
  /^emboss:\/\/join\/1\/([A-Za-z0-9_-]{22})\/?#([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/i

export function formatInviteLink({ room, secret, hostKeyHash }: BoardInvite): string {
  const [roomText, secretText, hashText] = [room, secret, hostKeyHash].map((bytes) =>
    buffer.toBase64UrlEncoded(bytes)
  )
  return `${LINK_START}${HOSTING_PROTOCOL}/${roomText}#${secretText}.${hashText}`
}

function decode(text: string, length: number): Uint8Array | null {
  const bytes = buffer.fromBase64UrlEncoded(text)
  // The last character holds bits no byte uses; only one spelling of each value is a link.
  if (bytes.length !== length || buffer.toBase64UrlEncoded(bytes) !== text) return null
  return new Uint8Array(bytes)
}

/** Reads the link a text starts with, and how long it is. */
function readLink(text: string): { found: FoundInvite; length: number } {
  const version = VERSION_PATTERN.exec(text)
  if (version && Number(version[1]) !== HOSTING_PROTOCOL) {
    const newer = Number(version[1]) > HOSTING_PROTOCOL
    return { found: { kind: 'other-version', newer }, length: version[0].length }
  }
  const match = LINK_PATTERN.exec(text)
  if (!match) return { found: { kind: 'damaged' }, length: 0 }
  const room = decode(match[1], INVITE_ROOM_BYTES)
  const secret = decode(match[2], INVITE_SECRET_BYTES)
  const hostKeyHash = decode(match[3], HOST_KEY_HASH_BYTES)
  if (!room || !secret || !hostKeyHash) return { found: { kind: 'damaged' }, length: 0 }
  return {
    found: { kind: 'invite', invite: { room, secret, hostKeyHash } },
    length: match[0].length
  }
}

/** Reads a text that must be one link and nothing else, as a clicked link handed to the app is. */
export function parseInviteLink(text: string): FoundInvite {
  if (!text.toLowerCase().startsWith(LINK_START)) return { kind: 'none' }
  if (text.length > MAX_PASTED_LENGTH) return { kind: 'damaged' }
  const { found, length } = readLink(text)
  return found.kind === 'invite' && length !== text.length ? { kind: 'damaged' } : found
}

/** The first whole board link in a text, as people paste links with the message around them. */
export function findInviteLink(text: string): FoundInvite {
  if (text.length > MAX_PASTED_LENGTH) return { kind: 'none' }
  const lower = text.toLowerCase()
  let fallback: FoundInvite = { kind: 'none' }
  for (let at = lower.indexOf(LINK_START); at !== -1; at = lower.indexOf(LINK_START, at + 1)) {
    const { found } = readLink(text.slice(at))
    if (found.kind === 'invite') return found
    // A link of another version says more than one that cannot be read.
    if (fallback.kind !== 'other-version') fallback = found
  }
  return fallback
}
