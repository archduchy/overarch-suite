import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import { LAZY_IMAGE_PREFIX, isLazyImageName } from '@open-pencil/scene-graph/images'

/** The bytes a painted picture's name begins with where a record holds it: its prefix as text. */
const LAZY_MARK = new TextEncoder().encode(LAZY_IMAGE_PREFIX)
const LAZY_LENGTH = LAZY_MARK.length + 16

/**
 * An image's name as a record holds it. A painted picture's name is no hash, so it is marked: a
 * file names the picture by its bytes instead, but until then the record must still find it.
 */
export function imageNameToBytes(name: string): Uint8Array {
  if (!isLazyImageName(name)) return hexToBytes(name)
  const digits = hexToBytes(name.slice(LAZY_IMAGE_PREFIX.length))
  return new Uint8Array([...LAZY_MARK, ...digits])
}

/** The name `imageNameToBytes` made `bytes` from. */
export function imageNameFromBytes(bytes: Uint8Array): string {
  const isLazy =
    bytes.length === LAZY_LENGTH && LAZY_MARK.every((byte, index) => bytes[index] === byte)
  return isLazy
    ? LAZY_IMAGE_PREFIX + bytesToHex(bytes.subarray(LAZY_MARK.length))
    : bytesToHex(bytes)
}
