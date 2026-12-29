import type { RGBAImage } from '#core/io/formats/raster'

const CHANNELS = 4
const FULL = 255
/** Differences this small are rounding, not the layer. */
const SAME = 1.5 / FULL

/**
 * What to lay over the pixels `without` a layer to get those `withLayer`, as plain unblended
 * colour: at each pixel the least covering colour that makes the difference, so where the
 * backdrop later moves or changes, as little as possible of the old one shows.
 */
export function backdropFreePixels(withLayer: RGBAImage, without: RGBAImage): RGBAImage {
  const data = new Uint8Array(withLayer.data.length)
  for (let at = 0; at < data.length; at += CHANNELS) {
    const behind = without.data[at + 3] / FULL
    const total = withLayer.data[at + 3] / FULL
    // What the see-through part of the backdrop needs, then what each colour needs.
    let alpha = behind < 1 ? Math.max(0, (total - behind) / (1 - behind)) : 0
    const before = [0, 1, 2].map((channel) => (without.data[at + channel] / FULL) * behind)
    const after = [0, 1, 2].map((channel) => (withLayer.data[at + channel] / FULL) * total)
    for (const channel of [0, 1, 2]) {
      const change = after[channel] - before[channel]
      if (Math.abs(change) <= SAME) continue
      // after = colour × alpha + before × (1 − alpha), with the colour between 0 and 1.
      const least =
        change < 0 ? -change / before[channel] : change / Math.max(SAME, 1 - before[channel])
      alpha = Math.max(alpha, least)
    }
    alpha = Math.min(1, Math.ceil(alpha * FULL) / FULL)
    if (alpha === 0) continue
    for (const channel of [0, 1, 2]) {
      const value = (after[channel] - before[channel] * (1 - alpha)) / alpha
      data[at + channel] = Math.round(Math.min(1, Math.max(0, value)) * FULL)
    }
    data[at + 3] = Math.round(alpha * FULL)
  }
  return { width: withLayer.width, height: withLayer.height, data }
}
