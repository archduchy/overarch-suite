import type { RGBAImage } from '#core/io/formats/raster'

const CHANNELS = 4
const ALPHA = 3
/** How many pixels past the drawing its edge colour is carried, enough for smaller copies. */
const REACH = 8

/**
 * Carries the colour at a drawing's edge into the see-through pixels round it, their alpha left
 * at 0. Roblox blends neighbouring pixels when it draws a picture smaller or larger, and see-through
 * ones are black in an image file, which would show as a dark line round every shape.
 */
export function bleedEdges({ width, height, data }: RGBAImage): void {
  const count = width * height
  const filled = new Uint8Array(count)
  let edge: number[] = []
  for (let pixel = 0; pixel < count; pixel++)
    if (data[pixel * CHANNELS + ALPHA] > 0) filled[pixel] = 1
  const neighbours = (pixel: number, visit: (other: number) => void) => {
    const x = pixel % width
    if (x > 0) visit(pixel - 1)
    if (x < width - 1) visit(pixel + 1)
    if (pixel >= width) visit(pixel - width)
    if (pixel < count - width) visit(pixel + width)
  }
  for (let pixel = 0; pixel < count; pixel++) {
    if (!filled[pixel]) continue
    const x = pixel % width
    const open =
      (x > 0 && !filled[pixel - 1]) ||
      (x < width - 1 && !filled[pixel + 1]) ||
      (pixel >= width && !filled[pixel - width]) ||
      (pixel < count - width && !filled[pixel + width])
    if (open) edge.push(pixel)
  }
  for (let step = 0; step < REACH && edge.length > 0; step++) {
    const next: number[] = []
    for (const pixel of edge) {
      neighbours(pixel, (other) => {
        if (filled[other]) return
        filled[other] = 1
        const from = pixel * CHANNELS
        data.copyWithin(other * CHANNELS, from, from + ALPHA)
        next.push(other)
      })
    }
    edge = next
  }
}
