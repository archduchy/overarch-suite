import { pictureStoreOf } from '@open-pencil/core/pixels'
import type { TileGrid } from '@open-pencil/pixels'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { imageHeader } from '@open-pencil/scene-graph/images'

/** The longer side of a mask in the layer list, in pixels: twice its size at a large scale. */
const EDGE = 32

/** How many masks of a document keep their small picture; the longest unused goes first. */
const KEPT = 200

const thumbnails = new WeakMap<SceneGraph, Map<string, Promise<ImageBitmap | null>>>()

/** How many places along a side are looked at for one pixel of the small picture. */
const LOOKS = 4

/** The size the small picture of one this large has. */
function smallSize({ width, height }: { width: number; height: number }) {
  const scale = Math.min(1, EDGE / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  }
}

/** The pixels of a mask made small, each the mean of places spread evenly over what it stands for. */
export function smallMask(grid: TileGrid) {
  const { width, height } = smallSize(grid)
  const data = new Uint8ClampedArray(width * height * 4)
  const place = (at: number, look: number, side: number, whole: number) =>
    Math.floor(((at + (look + 0.5) / LOOKS) * whole) / side)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0
      for (let look = 0; look < LOOKS * LOOKS; look++) {
        const column = place(x, look % LOOKS, width, grid.width)
        sum += grid.colorAt(column, place(y, Math.floor(look / LOOKS), height, grid.height))[0]
      }
      const grey = sum / (LOOKS * LOOKS)
      data.set([grey, grey, grey, 255], (y * width + x) * 4)
    }
  }
  return { data, width, height }
}

async function decode(graph: SceneGraph, image: string): Promise<ImageBitmap | null> {
  // The pixels of a mask worked on here are at hand, and making its file for this takes seconds.
  const grid = await pictureStoreOf(graph)?.pixels(image)
  if (grid) {
    const { data: pixels, width, height } = smallMask(grid)
    return createImageBitmap(new ImageData(pixels, width, height))
  }
  const data = graph.images.get(image)
  const header = data && imageHeader(data)
  if (!data || !header) return null
  const { width, height } = smallSize(header)
  return createImageBitmap(new Blob([data.slice()]), {
    resizeWidth: width,
    resizeHeight: height,
    resizeQuality: 'medium'
  })
}

/** A mask of the document made small, decoded once; null while its picture isn't there. */
export async function maskThumbnail(graph: SceneGraph, image: string) {
  const kept = thumbnails.get(graph) ?? new Map<string, Promise<ImageBitmap | null>>()
  thumbnails.set(graph, kept)
  const small = kept.get(image) ?? decode(graph, image)
  kept.delete(image)
  kept.set(image, small)
  const oldest = kept.keys().next().value
  if (kept.size > KEPT && oldest !== undefined) kept.delete(oldest)
  const bitmap = await small
  // A picture that comes later, as on a shared board, is looked for again.
  if (!bitmap) kept.delete(image)
  return bitmap
}
