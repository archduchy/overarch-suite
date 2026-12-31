import type { CanvasKit, ColorSpace, Image } from '@open-pencil/canvaskit'
import { PNGError, TileGrid, decodeInBackground, decodePNG } from '@open-pencil/pixels'

import { getCanvasKit } from '#core/canvaskit'

import { workerStrokePool } from './work/strokes/pool'

const PNG_SIGNATURE = 0x89504e47
/** Chunks that give a PNG's colours another meaning than sRGB, which the canvas converts. */
const PROFILES: ReadonlySet<string> = new Set(['iCCP', 'cICP', 'gAMA', 'cHRM'])
const NAMES = new TextDecoder('latin1')

/**
 * Whether the file's own bytes are the colours the canvas shows, so they can be read exactly,
 * with the colour see-through pixels keep. The canvas would lose that one.
 */
function isPlainPNG(file: Uint8Array): boolean {
  if (file.length < 33) return false
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  if (view.getUint32(0) !== PNG_SIGNATURE) return false
  const chunks = new Set<string>()
  for (let at = 8; at + 12 <= file.length; at += 12 + view.getUint32(at)) {
    const type = NAMES.decode(file.subarray(at + 4, at + 8))
    if (type === 'IDAT') break
    chunks.add(type)
  }
  // An sRGB chunk says what gamma and primaries only approximate.
  if (chunks.has('sRGB') && !chunks.has('iCCP') && !chunks.has('cICP')) return true
  return [...PROFILES].every((type) => !chunks.has(type))
}

/** The pixels of a decoded picture, its colors as `colorSpace` has them. */
export function pixelsIn(ck: CanvasKit, image: Image, colorSpace: ColorSpace): TileGrid | null {
  const width = image.width()
  const height = image.height()
  const pixels = image.readPixels(0, 0, {
    width,
    height,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace
  })
  return pixels instanceof Uint8Array ? TileGrid.fromRgba(pixels, width, height) : null
}

function decodeAsDrawn(ck: CanvasKit, file: Uint8Array): TileGrid | null {
  const image = ck.MakeImageFromEncoded(file)
  if (!image) return null
  try {
    return pixelsIn(ck, image, ck.ColorSpace.SRGB)
  } finally {
    image.delete()
  }
}

/** A PNG read exactly, by a worker where there is one; null for one that does not read so. */
async function decodeExactly(file: Uint8Array): Promise<TileGrid | null> {
  const pool = workerStrokePool()
  if (pool) {
    try {
      return await decodeInBackground(pool, new Uint8Array(file))
    } catch (error) {
      // The file's fault or the worker's: read here, only the first gives null.
      console.warn('[Painting] A worker could not read a picture:', error)
    }
  }
  return decodePNG(file).catch((error: unknown) => {
    if (error instanceof PNGError) return null
    throw error
  })
}

/** The pixels of an image file, as the canvas shows it; null for one it cannot show. */
export async function decodePicture(
  file: Uint8Array,
  ck: CanvasKit | null
): Promise<TileGrid | null> {
  if (isPlainPNG(file)) {
    // An interlaced one, for example, does not: as the canvas shows it.
    const exact = await decodeExactly(file)
    if (exact) return exact
  }
  return decodeAsDrawn(ck ?? (await getCanvasKit()), file)
}
