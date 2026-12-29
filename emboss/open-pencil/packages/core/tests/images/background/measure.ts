import type { Pixels } from './draw'
import { PASS_MARKS } from './marks'

export interface Score {
  /** Share of the subject's pixels that came out less than 90% opaque. */
  inside: number
  /** Share of the background's pixels that came out more than 10% opaque. */
  outside: number
  /** Share of the edge's pixels whose opacity is off by more than a quarter. */
  edge: number
  /** Mean difference along the edge from the true picture, of 255, on a contrasting ground. */
  fringe: number
}

export function passes(score: Score): boolean {
  return (
    score.inside <= PASS_MARKS.inside &&
    score.outside <= PASS_MARKS.outside &&
    score.edge <= PASS_MARKS.edge &&
    score.fringe <= PASS_MARKS.fringe
  )
}

const FULL = 250
const CLEAR = 5

/** Marks every clear or partly clear pixel that the picture's edge reaches without crossing the subject. */
function outsideOf({ data, width, height }: Pixels): Uint8Array {
  const reached = new Uint8Array(width * height)
  const queue = new Int32Array(width * height)
  let end = 0
  const reach = (index: number) => {
    if (reached[index] || data[index * 4 + 3] >= FULL) return
    reached[index] = 1
    queue[end++] = index
  }
  for (let x = 0; x < width; x++) {
    reach(x)
    reach((height - 1) * width + x)
  }
  for (let y = 0; y < height; y++) {
    reach(y * width)
    reach(y * width + width - 1)
  }
  for (let start = 0; start < end; start++) {
    const index = queue[start]
    const x = index % width
    if (x > 0) reach(index - 1)
    if (x < width - 1) reach(index + 1)
    if (index >= width) reach(index - width)
    if (index < width * (height - 1)) reach(index + width)
  }
  return reached
}

/** Largest enclosed gap, as between hairs, that may be kept or cleared, as a share of the picture. */
const GAP = 0.001

/** Marks the pixels of small gaps that the subject encloses. */
function smallGaps(subject: Pixels, outside: Uint8Array): Uint8Array {
  const { data, width, height } = subject
  const total = width * height
  const gaps = new Uint8Array(total)
  const seen = new Uint8Array(total)
  for (let first = 0; first < total; first++) {
    if (seen[first] || outside[first] || data[first * 4 + 3] >= FULL) continue
    const found = [first]
    seen[first] = 1
    // The list grows while it is walked.
    for (const index of found) {
      const x = index % width
      for (const next of [
        x > 0 ? index - 1 : -1,
        x < width - 1 ? index + 1 : -1,
        index - width,
        index + width
      ]) {
        if (next < 0 || next >= total || seen[next] || outside[next]) continue
        if (data[next * 4 + 3] >= FULL) continue
        seen[next] = 1
        found.push(next)
      }
    }
    if (found.length < total * GAP) for (const index of found) gaps[index] = 1
  }
  return gaps
}

/** The opacity a right answer has, with the background inside the subject kept or cleared. */
export function rightOpacity(subject: Pixels, holes: boolean): Uint8Array {
  const count = subject.width * subject.height
  const opacity = new Uint8Array(count)
  const outside = holes ? null : outsideOf(subject)
  for (let index = 0; index < count; index++) {
    opacity[index] = outside && !outside[index] ? 255 : subject.data[index * 4 + 3]
  }
  return opacity
}

/**
 * Scores `result` against the truth: the opacity of a right answer, and the colour of the subject,
 * or of the picture where the background is kept.
 */
export function measure(result: Pixels, picture: Pixels, subject: Pixels, holes: boolean): Score {
  const { width, height } = subject
  const right = rightOpacity(subject, holes)
  const gaps = smallGaps(subject, outsideOf(subject))
  let light = 0
  for (let index = 0; index < 400; index++) light += picture.data[index * 4 + 1]
  const ground = light / 400 > 127 ? 0 : 255
  const partly = (index: number) => right[index] > CLEAR && right[index] < FULL
  const besidePartly = (index: number, x: number, y: number) =>
    partly(index) ||
    (x > 0 && partly(index - 1)) ||
    (x < width - 1 && partly(index + 1)) ||
    (y > 0 && partly(index - width)) ||
    (y < height - 1 && partly(index + width))
  const counts = { inside: 0, outside: 0, edge: 0 }
  const wrong = { inside: 0, outside: 0, edge: 0 }
  let difference = 0
  for (let y = 0, index = 0; y < height; y++) {
    for (let x = 0; x < width; x++, index++) {
      if (gaps[index]) continue
      const opacity = result.data[index * 4 + 3]
      if (besidePartly(index, x, y)) {
        counts.edge++
        if (Math.abs(opacity - right[index]) > 64) wrong.edge++
        const source = subject.data[index * 4 + 3] >= right[index] ? subject : picture
        for (let channel = 0; channel < 3; channel++) {
          const at = index * 4 + channel
          const got = (result.data[at] * opacity + ground * (255 - opacity)) / 255
          const truth = (source.data[at] * right[index] + ground * (255 - right[index])) / 255
          difference += Math.abs(got - truth) / 3
        }
      } else if (right[index] >= FULL) {
        counts.inside++
        if (opacity < 230) wrong.inside++
      } else {
        counts.outside++
        if (opacity > 25) wrong.outside++
      }
    }
  }
  const share = (part: keyof typeof counts) => (counts[part] ? wrong[part] / counts[part] : 0)
  return {
    inside: share('inside'),
    outside: share('outside'),
    edge: share('edge'),
    fringe: counts.edge ? difference / counts.edge : 0
  }
}
