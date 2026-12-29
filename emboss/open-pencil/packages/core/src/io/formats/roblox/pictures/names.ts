import { fileNameKey } from '#core/io/file-names'

const LONGEST = 50
/** Names layers get by themselves, which say nothing about the picture. */
const GENERIC =
  /^(?:vector|union|subtract|intersect|exclude|group|frame|rectangle|ellipse|line|polygon|star|icon|image|picture|boolean|path|shape|layer|mask|instance)(?: ?\d+)?$/i
/** The names Windows keeps for devices, whatever follows them. */
const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i

/**
 * A picture's name as pasted lines are searched for it: without case and signs between words, which
 * people and Studio write their own way.
 */
export const pictureNameKey = (name: string): string =>
  fileNameKey(name)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** `name` in the letters, digits, spaces, and dashes that every system and Roblox keep as they are. */
function plainName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{Mn}/gu, '')
    .replace(/[^A-Za-z0-9 _-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LONGEST)
    .trim()
}

/** Gives pictures names no two of which are one on a system that ignores case, or in a pasted line. */
export class PictureNames {
  readonly #taken = new Set<string>()

  /** A name after the layer's own, led by what holds it when its own says nothing. */
  next(name: string, holder: string): string {
    const own = plainName(name)
    const led = GENERIC.test(own) || !own ? plainName(`${plainName(holder)} ${own}`) : own
    const stem = !pictureNameKey(led) || RESERVED.test(led) ? plainName(`Picture ${led}`) : led
    let result = stem
    for (let number = 2; this.#taken.has(pictureNameKey(result)); number++) {
      const tail = ` ${number}`
      result = stem.slice(0, LONGEST - tail.length).trimEnd() + tail
    }
    this.#taken.add(pictureNameKey(result))
    return result
  }
}
