import { robloxTextWidth, type RobloxFont } from './index'

export type RobloxFace = Pick<RobloxFont, 'family' | 'weight'>

/** The smallest and tallest line Roblox sets for text that fits its box. */
export const SMALLEST_TEXT = 1
export const TALLEST_TEXT = 100

/** A line of wrapped text: where it starts and ends in it, and its width in ems. */
export interface WrappedLine {
  start: number
  end: number
  width: number
}

/** How far the letters of `text` from `start` go before they are wider than `room`; one at least. */
function brokenAt(face: RobloxFace, text: string, start: number, end: number, room: number) {
  let at = start
  let width = 0
  for (const letter of text.slice(start, end)) {
    const wide = robloxTextWidth(face, letter)
    if (at > start && width + wide > room) break
    width += wide
    at += letter.length
  }
  return at
}

/** Whether one of the words is wider than a line, so that it breaks inside. */
export function breaksWords(face: RobloxFace, text: string, room: number): boolean {
  return text.split(/\s+/).some((word) => robloxTextWidth(face, word) > room)
}

/**
 * The lines Roblox breaks `text` into when they may be `room` ems wide: after a space, and inside
 * a word only where that alone is wider than a line. A space that ends a line takes no room.
 */
export function robloxLines(face: RobloxFace, text: string, room: number): WrappedLine[] {
  const lines: WrappedLine[] = []
  const add = (start: number, end: number) =>
    lines.push({ start, end, width: robloxTextWidth(face, text.slice(start, end).trimEnd()) })
  let paragraph = 0
  for (const content of text.split('\n')) {
    const stop = paragraph + content.length
    let start = paragraph
    let at = paragraph
    for (const word of content.match(/\S*\s*/g) ?? []) {
      if (word === '') continue
      const end = at + word.trimEnd().length
      if (at > start && robloxTextWidth(face, text.slice(start, end)) > room) {
        add(start, at)
        start = at
      }
      while (robloxTextWidth(face, text.slice(start, end)) > room) {
        const cut = brokenAt(face, text, start, end, room)
        if (cut >= end) break
        add(start, cut)
        start = cut
      }
      at += word.length
    }
    add(start, stop)
    paragraph = stop + 1
  }
  return lines
}
