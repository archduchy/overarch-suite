import type { Rect, Size } from '@open-pencil/scene-graph/primitives'

import type { RGBAImage } from './index'

/** How much each source pixel gives to pixel `index` of `count`: linear up, the mean of all down. */
function weights(from: number, length: number, index: number, count: number) {
  const step = length / count
  const span = Math.max(1, step)
  const middle = from + (index + 0.5) * step
  const start = middle - span / 2
  const end = middle + span / 2
  const parts: { at: number; share: number }[] = []
  for (let at = Math.floor(start); at < end; at++) {
    const share = Math.min(at + 1, end) - Math.max(at, start)
    if (share > 0) parts.push({ at: Math.min(Math.max(at, from), from + length - 1), share })
  }
  return parts.map(({ at, share }) => ({ at, share: share / span }))
}

/** The part of a picture in `area`, scaled to `size`. */
export function resampled({ data, width }: RGBAImage, area: Rect, size: Size): RGBAImage {
  const columns = Array.from({ length: size.width }, (_, x) =>
    weights(area.x, area.width, x, size.width)
  )
  const across = new Float32Array(size.width * area.height * 4)
  for (let y = 0; y < area.height; y++)
    columns.forEach((parts, x) => {
      const to = (y * size.width + x) * 4
      for (const { at, share } of parts) {
        const from = ((area.y + y) * width + at) * 4
        for (let channel = 0; channel < 4; channel++)
          across[to + channel] += data[from + channel] * share
      }
    })
  const result = new Uint8Array(size.width * size.height * 4)
  const sums = new Float32Array(size.width * 4)
  for (let y = 0; y < size.height; y++) {
    sums.fill(0)
    for (const { at, share } of weights(0, area.height, y, size.height)) {
      const from = at * size.width * 4
      for (let index = 0; index < sums.length; index++) sums[index] += across[from + index] * share
    }
    for (let index = 0; index < sums.length; index++)
      result[y * size.width * 4 + index] = Math.round(sums[index])
  }
  return { ...size, data: result }
}
