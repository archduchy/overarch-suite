import type { Image } from '@open-pencil/canvaskit'
import { TILE, txOf, tyOf, type PixelRect, type Tile } from '@open-pencil/pixels'

import type { PaintedTextures } from '#core/canvas/images/painted'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'

import { WHOLE_TILE, addChanged, type Changed, type PictureLevels } from './levels'

/** Textures kept for pictures no session paints on, before the longest unused go. */
const KEPT_BYTES = 512 * 1024 * 1024

const EMPTY = new Uint8Array(TILE * TILE * 4)

/** One level of a picture on the GPU, or decoded where there is none. */
interface LevelImage {
  readonly width: number
  readonly height: number
  image: Image | null
  texture: WebGLTexture | null
  /** What the image does not show yet. */
  changed: Changed
}

const UNPACK = [
  'UNPACK_PREMULTIPLY_ALPHA_WEBGL',
  'UNPACK_FLIP_Y_WEBGL',
  'UNPACK_ALIGNMENT',
  'UNPACK_ROW_LENGTH',
  'UNPACK_SKIP_PIXELS',
  'UNPACK_SKIP_ROWS'
] as const

/** Runs `upload` with the settings straight pixels need, and gives Skia back the ones it had. */
function withUploadSettings(gl: WebGL2RenderingContext, upload: () => void): void {
  const bound: unknown = gl.getParameter(gl.TEXTURE_BINDING_2D)
  const buffer: unknown = gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING)
  const before = UNPACK.map((name): unknown => gl.getParameter(gl[name]))
  gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH, TILE)
  try {
    upload()
  } finally {
    UNPACK.forEach((name, i) => {
      gl.pixelStorei(gl[name], Number(before[i]))
    })
    gl.bindTexture(gl.TEXTURE_2D, bound instanceof WebGLTexture ? bound : null)
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, buffer instanceof WebGLBuffer ? buffer : null)
  }
}

/** A tile's rows as premultiplied pixels, rounded as the GPU's upload and Skia's decoder do. */
function premultiplied(tile: Tile, out: Uint8Array, width: number, height: number, key: number) {
  const left = txOf(key) * TILE
  const top = tyOf(key) * TILE
  const cols = Math.min(TILE, width - left)
  const rows = Math.min(TILE, height - top)
  for (let y = 0; y < rows; y++) {
    let from = y * TILE * 4
    let to = ((top + y) * width + left) * 4
    for (let x = 0; x < cols; x++, from += 4, to += 4) {
      const alpha = tile[from + 3]
      out[to] = Math.round((tile[from] * alpha) / 255)
      out[to + 1] = Math.round((tile[from + 1] * alpha) / 255)
      out[to + 2] = Math.round((tile[from + 2] * alpha) / 255)
      out[to + 3] = alpha
    }
  }
}

/** The images of one picture's levels in one renderer. */
class PictureTextures {
  private readonly levels = new Map<number, LevelImage>()
  bytes = 0

  constructor(
    private readonly r: SkiaRenderer,
    private readonly picture: PictureLevels
  ) {}

  touch(changed: readonly Changed[]): void {
    for (const [n, level] of this.levels) {
      for (const [key, box] of changed[n] ?? []) addChanged(level.changed, key, box)
    }
  }

  image(n: number): Image | null {
    const tiles = this.picture.level(n)
    let level = this.levels.get(n)
    if (!level) {
      const width = Math.max(1, this.picture.grid.width >> n)
      const height = Math.max(1, this.picture.grid.height >> n)
      const changed: Changed = new Map()
      for (const key of tiles.keys()) changed.set(key, { ...WHOLE_TILE })
      level = { width, height, image: null, texture: null, changed }
      this.levels.set(n, level)
      this.bytes += width * height * 4
    }
    if (level.image && level.changed.size === 0) return level.image
    if (this.r.gl) this.upload(this.r.gl, level, tiles)
    else this.decode(level, tiles)
    level.changed = new Map()
    return level.image
  }

  private upload(
    gl: WebGL2RenderingContext,
    level: LevelImage,
    tiles: ReadonlyMap<number, Tile>
  ): void {
    const { width, height } = level
    withUploadSettings(gl, () => {
      if (!level.texture) {
        level.texture = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, level.texture)
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height)
      }
      gl.bindTexture(gl.TEXTURE_2D, level.texture)
      for (const [key, box] of level.changed) sendTile(gl, level, key, box, tiles.get(key))
    })
    if (level.image || !level.texture) return
    const { ck, surface } = this.r
    // The image owns the texture from here on.
    level.image = surface.makeImageFromTexture(level.texture, {
      width,
      height,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Premul,
      colorSpace: ck.ColorSpace.SRGB
    })
  }

  private decode(level: LevelImage, tiles: ReadonlyMap<number, Tile>): void {
    const { width, height } = level
    const { ck } = this.r
    const pixels = new Uint8Array(width * height * 4)
    for (const [key, tile] of tiles) premultiplied(tile, pixels, width, height, key)
    level.image?.delete()
    const info = {
      width,
      height,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Premul,
      colorSpace: ck.ColorSpace.SRGB
    }
    level.image = ck.MakeImage(info, pixels, width * 4)
  }

  release(): void {
    for (const level of this.levels.values()) level.image?.delete()
    this.levels.clear()
    this.bytes = 0
  }
}

/** Sends the part `box` of a tile to the bound texture; a missing tile is see-through. */
function sendTile(
  gl: WebGL2RenderingContext,
  { width, height }: LevelImage,
  key: number,
  box: PixelRect,
  tile: Tile | undefined
): void {
  const left = txOf(key) * TILE
  const top = tyOf(key) * TILE
  const cols = Math.min(box.x1, width - left) - box.x0
  const rows = Math.min(box.y1, height - top) - box.y0
  if (cols <= 0 || rows <= 0) return
  gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, box.x0)
  gl.pixelStorei(gl.UNPACK_SKIP_ROWS, box.y0)
  const bytes = tile ? new Uint8Array(tile.buffer, tile.byteOffset, tile.byteLength) : EMPTY
  const { RGBA, TEXTURE_2D, UNSIGNED_BYTE } = gl
  gl.texSubImage2D(
    TEXTURE_2D,
    0,
    left + box.x0,
    top + box.y0,
    cols,
    rows,
    RGBA,
    UNSIGNED_BYTE,
    bytes
  )
}

/** Every painted picture's images in one renderer; they go with its GPU context. */
export class RendererTextures implements PaintedTextures {
  /** Longest unused first. */
  private readonly pictures = new Map<PictureLevels, PictureTextures>()
  readonly largestSide: number

  constructor(private readonly r: SkiaRenderer) {
    const largest: unknown = r.gl?.getParameter(r.gl.MAX_TEXTURE_SIZE)
    this.largestSide = typeof largest === 'number' ? largest : Number.POSITIVE_INFINITY
  }

  static of(r: SkiaRenderer): RendererTextures {
    const held = r.images.painted
    if (held instanceof RendererTextures) return held
    const made = new RendererTextures(r)
    r.images.painted = made
    return made
  }

  image(picture: PictureLevels, level: number): Image | null {
    const held = this.pictures.get(picture) ?? new PictureTextures(this.r, picture)
    this.pictures.delete(picture)
    this.pictures.set(picture, held)
    const image = held.image(level)
    this.freeUnused(held)
    return image
  }

  touch(picture: PictureLevels, changed: readonly Changed[]): void {
    this.pictures.get(picture)?.touch(changed)
  }

  forget(picture: PictureLevels): void {
    this.pictures.get(picture)?.release()
    this.pictures.delete(picture)
  }

  /** Bytes of every image held here. */
  get bytes(): number {
    let bytes = 0
    for (const held of this.pictures.values()) bytes += held.bytes
    return bytes
  }

  private freeUnused(current: PictureTextures): void {
    let { bytes } = this
    for (const [picture, held] of this.pictures) {
      if (bytes <= KEPT_BYTES || held === current) return
      bytes -= held.bytes
      this.forget(picture)
    }
  }

  release(): void {
    for (const held of this.pictures.values()) held.release()
    this.pictures.clear()
  }
}
