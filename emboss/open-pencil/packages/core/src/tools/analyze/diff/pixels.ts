import type { RGBAImage } from '#core/io/formats/raster'

/** pixelmatch paints mismatches in this color over a faded grayscale copy of the source. */
export const DIFF_COLOR: [number, number, number] = [255, 0, 0]

/** A layer as it is drawn. */
export interface RenderedLayer {
  image: RGBAImage
  /** World coordinates of pixel (0, 0). */
  originX: number
  originY: number
}
