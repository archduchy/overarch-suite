import type { Canvas, Paint } from '@open-pencil/canvaskit'
import { expectDefined } from '@open-pencil/test-support/assert'

import { getCanvasKit } from '#core/canvaskit'

export const ck = await getCanvasKit()

export type RGB = readonly [number, number, number]

/** Unpremultiplied RGBA pixels. */
export interface Pixels {
  data: Uint8ClampedArray
  width: number
  height: number
}

const PIXEL_FORMAT = {
  alphaType: ck.AlphaType.Unpremul,
  colorType: ck.ColorType.RGBA_8888,
  colorSpace: ck.ColorSpace.SRGB
}

/** Repeatable random numbers in [0, 1). */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

export function gaussianFrom(seed: number): () => number {
  const random = randomFrom(seed)
  return () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
}

/** What `draw` paints on a clear canvas whose shorter side measures 100. */
export function drawn(width: number, height: number, draw: (brush: Brush) => void): Pixels {
  const surface = expectDefined(ck.MakeSurface(width, height), 'surface')
  const canvas = surface.getCanvas()
  canvas.clear(ck.TRANSPARENT)
  const unit = Math.min(width, height) / 100
  canvas.scale(unit, unit)
  draw(new Brush(canvas))
  const pixels = expectDefined(
    canvas.readPixels(0, 0, { ...PIXEL_FORMAT, width, height }),
    'pixels'
  )
  const data = new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.length).slice()
  surface.delete()
  return { data, width, height }
}

/** The picture as a JPEG file of this quality gives it back. */
export function throughJPEG(pixels: Pixels, quality: number): Pixels {
  return decoded(encoded(pixels, ck.ImageFormat.JPEG, quality))
}

export function encoded(pixels: Pixels, format = ck.ImageFormat.PNG, quality = 100): Uint8Array {
  const { data, width, height } = pixels
  const image = expectDefined(
    ck.MakeImage({ ...PIXEL_FORMAT, width, height }, data, width * 4),
    'image'
  )
  const bytes = expectDefined(image.encodeToBytes(format, quality), 'encoded picture')
  image.delete()
  return bytes
}

export function decoded(bytes: Uint8Array): Pixels {
  const image = expectDefined(ck.MakeImageFromEncoded(bytes), 'decoded picture')
  const width = image.width()
  const height = image.height()
  const pixels = expectDefined(image.readPixels(0, 0, { ...PIXEL_FORMAT, width, height }), 'pixels')
  image.delete()
  return {
    data: new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.length),
    width,
    height
  }
}

/** The pictures side by side on a checkered ground, each at most `side` pixels, as a PNG file. */
export function sheet(pictures: readonly Pixels[], side = 900): Uint8Array {
  const [{ width, height }] = pictures
  const scale = Math.min(1, side / Math.max(width, height))
  const [shownWidth, shownHeight] = [Math.round(width * scale), Math.round(height * scale)]
  const surface = expectDefined(
    ck.MakeSurface((shownWidth + 16) * pictures.length + 16, shownHeight + 32),
    'surface'
  )
  const canvas = surface.getCanvas()
  canvas.clear(ck.Color(120, 120, 120))
  const square = new ck.Paint()
  pictures.forEach((pixels, index) => {
    const left = 16 + index * (shownWidth + 16)
    const image = expectDefined(
      ck.MakeImage({ ...PIXEL_FORMAT, width, height }, pixels.data, width * 4),
      'image'
    )
    canvas.save()
    canvas.translate(left, 16)
    canvas.clipRect(ck.XYWHRect(0, 0, shownWidth, shownHeight), ck.ClipOp.Intersect, false)
    for (let y = 0; y < shownHeight; y += 12) {
      for (let x = 0; x < shownWidth; x += 12) {
        const light = (x + y) % 24 === 0
        square.setColor(light ? ck.Color(255, 255, 255) : ck.Color(190, 190, 200))
        canvas.drawRect(ck.XYWHRect(x, y, 12, 12), square)
      }
    }
    canvas.drawImageRectOptions(
      image,
      ck.XYWHRect(0, 0, width, height),
      ck.XYWHRect(0, 0, shownWidth, shownHeight),
      ck.FilterMode.Linear,
      ck.MipmapMode.Linear
    )
    canvas.restore()
    image.delete()
  })
  square.delete()
  const image = surface.makeImageSnapshot()
  const bytes = expectDefined(image.encodeToBytes(ck.ImageFormat.PNG, 100), 'encoded sheet')
  image.delete()
  surface.delete()
  return bytes
}

/** Paints shapes given as SVG paths. */
export class Brush {
  constructor(readonly canvas: Canvas) {}

  private painted(path: string, style: (paint: Paint) => void) {
    const paint = new ck.Paint()
    paint.setAntiAlias(true)
    style(paint)
    const shape = expectDefined(ck.Path.MakeFromSVGString(path), 'path')
    this.canvas.drawPath(shape, paint)
    shape.delete()
    paint.delete()
  }

  fill(path: string, color: RGB, alpha = 1) {
    this.painted(path, (paint) => paint.setColor(ck.Color(...color, alpha)))
  }

  /** A fill that goes from `from` at the left to `to` at the right, as a lit side does. */
  lit(path: string, from: RGB, to: RGB, x0 = 20, x1 = 80) {
    this.painted(path, (paint) =>
      paint.setShader(
        ck.Shader.MakeLinearGradient(
          [x0, 0],
          [x1, 40],
          [ck.Color(...from, 1), ck.Color(...to, 1)],
          [0, 1],
          ck.TileMode.Clamp
        )
      )
    )
  }

  line(path: string, color: RGB, width: number) {
    this.painted(path, (paint) => {
      paint.setStyle(ck.PaintStyle.Stroke)
      paint.setStrokeWidth(width)
      paint.setStrokeCap(ck.StrokeCap.Round)
      paint.setColor(ck.Color(...color, 1))
    })
  }

  /** A soft shadow of `path`, as opaque as `alpha` in its middle. */
  blurred(path: string, alpha: number, softness: number) {
    this.painted(path, (paint) => {
      paint.setColor(ck.Color(0, 0, 0, alpha))
      paint.setMaskFilter(ck.MaskFilter.MakeBlur(ck.BlurStyle.Normal, softness, true))
    })
  }
}
