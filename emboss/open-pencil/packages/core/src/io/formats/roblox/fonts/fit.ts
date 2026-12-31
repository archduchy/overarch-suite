import { lineRatio } from './index'
import { breaksWords, robloxLines, SMALLEST_TEXT, TALLEST_TEXT, type RobloxFace } from './wrap'

export interface FitRoom {
  width: number
  height: number
  /** The label's `LineHeight`. */
  spacing?: number
  least?: number
  most?: number
}

/**
 * The `TextSize` Roblox gives text that shrinks to fit: the largest whole number at which its
 * lines fit the box, no word broken where a smaller size can hold it.
 */
export function fittedTextSize(
  face: RobloxFace,
  text: string,
  { width, height, spacing = 1, least = SMALLEST_TEXT, most = TALLEST_TEXT }: FitRoom
): number {
  const ratio = lineRatio(face.family)
  const fits = (size: number) => {
    const room = (width * ratio) / size
    const lines = robloxLines(face, text, room).length
    return lines * size * spacing <= height && !breaksWords(face, text, room)
  }
  const [low, high] = [
    Math.max(SMALLEST_TEXT, Math.round(least)),
    Math.min(TALLEST_TEXT, Math.round(most))
  ]
  for (let size = high; size > low; size--) if (fits(size)) return size
  return low
}
