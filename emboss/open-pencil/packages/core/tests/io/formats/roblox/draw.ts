import { uniq } from 'es-toolkit/array'

import type { Canvas, CanvasKit, Color as SkColor, Image, Paint } from '@open-pencil/canvaskit'
import type { Rect } from '@open-pencil/scene-graph/primitives'
import { expectDefined } from '@open-pencil/test-support/assert'

import { drawnChildren, layOut, modifier, type StudioObject } from './studio'

/** Draws a laid-out model much as Roblox does, so an export can be held against the canvas. */
interface Studio {
  ck: CanvasKit
  canvas: Canvas
  boxes: ReadonlyMap<StudioObject, Rect>
  /** The exported PNGs by picture name. */
  pictures: ReadonlyMap<string, Uint8Array>
}

const CORNERS = ['TopLeftRadius', 'TopRightRadius', 'BottomRightRadius', 'BottomLeftRadius']

const udim = ([scale, offset]: number[], whole: number) => scale * whole + offset

function radiiOf(object: StudioObject, box: Rect): number[] {
  const corner = modifier(object, 'UICorner')
  if (!corner) return [0, 0, 0, 0]
  const shorter = Math.min(box.width, box.height)
  return CORNERS.map((name) =>
    Math.min(
      shorter / 2,
      udim(corner.numbers[name] ?? corner.numbers.CornerRadius ?? [0, 0], shorter)
    )
  )
}

const rounded = (box: Rect, radii: readonly number[], grow = 0) =>
  Float32Array.of(
    box.x - grow,
    box.y - grow,
    box.x + box.width + grow,
    box.y + box.height + grow,
    ...radii.flatMap((radius) => {
      const grown = radius > 0 ? Math.max(0, radius + grow) : 0
      return [grown, grown]
    })
  )

function withPaint(ck: CanvasKit, draw: (paint: Paint) => void) {
  const paint = new ck.Paint()
  paint.setAntiAlias(true)
  draw(paint)
  paint.delete()
}

function colorOf(ck: CanvasKit, color: number[] | undefined, transparency: number[] | undefined) {
  const [r, g, b] = color ?? [1, 1, 1]
  return ck.Color4f(r, g, b, 1 - (transparency?.[0] ?? 0))
}

/** A sequence's stops of `parts` numbers each, the time first; Roblox adds an unused last one. */
const stopsOf = (numbers: number[], parts: number) =>
  Array.from({ length: numbers.length / parts }, (_, index) =>
    numbers.slice(index * parts, (index + 1) * parts - 1)
  )

function valueAt(stops: number[][], time: number, part: number): number {
  const next = stops.findIndex(([at]) => at >= time)
  const [after, before] = [stops[next], stops[Math.max(0, next - 1)]]
  const share = after[0] > before[0] ? (time - before[0]) / (after[0] - before[0]) : 0
  return before[part] + (after[part] - before[part]) * share
}

/** A gradient's colours over `base` at every time its colour or its transparency has a stop. */
function gradientStops(ck: CanvasKit, gradient: StudioObject, base: number[]) {
  const colors = stopsOf(gradient.numbers.Color, 5)
  const clears = stopsOf(gradient.numbers.Transparency, 3)
  const at = uniq([...colors, ...clears].map(([time]) => time)).toSorted((a, b) => a - b)
  return {
    at,
    colors: at.map((time): SkColor => {
      const [r, g, b] = [1, 2, 3].map((part) => valueAt(colors, time, part) * base[part - 1])
      return ck.Color4f(r, g, b, 1 - valueAt(clears, time, 1))
    })
  }
}

function drawShadow({ ck, canvas }: Studio, shadow: StudioObject, box: Rect, radii: number[]) {
  const shorter = Math.min(box.width, box.height)
  const [xs, xo, ys, yo] = shadow.numbers.Offset
  const moved = {
    ...box,
    x: box.x + udim([xs, xo], box.width),
    y: box.y + udim([ys, yo], box.height)
  }
  const sigma = udim(shadow.numbers.BlurRadius, shorter) / 2
  const inset = shadow.texts.Inset === 'true'
  withPaint(ck, (paint) => {
    paint.setColor(colorOf(ck, shadow.numbers.Color, shadow.numbers.Transparency))
    if (sigma > 0) paint.setMaskFilter(ck.MaskFilter.MakeBlur(ck.BlurStyle.Normal, sigma, true))
    canvas.save()
    if (inset) {
      canvas.clipRRect(rounded(box, radii), ck.ClipOp.Intersect, true)
      const outside = rounded({ ...moved }, [0, 0, 0, 0], 4 * sigma + 200)
      canvas.drawDRRect(outside, rounded(moved, radii), paint)
    } else {
      if (shadow.texts.ShowBehindParent !== 'true')
        canvas.clipRRect(rounded(box, radii), ck.ClipOp.Difference, true)
      canvas.drawRRect(rounded(moved, radii), paint)
    }
    canvas.restore()
  })
}

/**
 * Puts the object's gradient on `paint`. A turned one ends where its line through the box's
 * middle meets the box's sides, times its scale.
 */
function paintGradient(
  { ck }: Studio,
  paint: Paint,
  object: StudioObject,
  box: Rect,
  base: number[]
) {
  const gradient = modifier(object, 'UIGradient')
  if (!gradient) return
  const { colors, at } = gradientStops(ck, gradient, base)
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  const turn = ((gradient.numbers.Rotation?.[0] ?? 0) * Math.PI) / 180
  const [scale] = gradient.numbers.Scale ?? [1]
  const half =
    scale *
    Math.min(box.width / 2 / Math.abs(Math.cos(turn)), box.height / 2 / Math.abs(Math.sin(turn)))
  const [across, down] = [Math.cos(turn) * half, Math.sin(turn) * half]
  const shader =
    gradient.numbers.Type[0] === 3
      ? ck.Shader.MakeRadialGradient([0, 0], 1, colors, at, ck.TileMode.Clamp, [
          (box.width / 2) * scale,
          0,
          x,
          0,
          (box.height / 2) * scale,
          y,
          0,
          0,
          1
        ])
      : ck.Shader.MakeLinearGradient(
          [x - across, y - down],
          [x + across, y + down],
          colors,
          at,
          ck.TileMode.Clamp
        )
  paint.setShader(shader)
}

function drawBackground(studio: Studio, object: StudioObject, box: Rect, radii: number[]) {
  const { ck, canvas } = studio
  const [transparency] = object.numbers.BackgroundTransparency ?? [0]
  if (transparency >= 1) return
  withPaint(ck, (paint) => {
    paint.setColor(colorOf(ck, object.numbers.BackgroundColor3, [transparency]))
    paintGradient(studio, paint, object, box, object.numbers.BackgroundColor3 ?? [1, 1, 1])
    canvas.drawRRect(rounded(box, radii), paint)
  })
}

function drawStroke(studio: Studio, stroke: StudioObject, box: Rect, radii: number[]) {
  const { ck, canvas } = studio
  const [thickness] = stroke.numbers.Thickness
  const scaled = stroke.numbers.StrokeSizingMode[0] === 1
  const width = scaled ? thickness * Math.min(box.width, box.height) : thickness
  // Outside, over the edge, or inside, by where the middle of the stroke runs.
  const grow = [width / 2, 0, -width / 2][stroke.numbers.BorderStrokePosition[0]]
  withPaint(ck, (paint) => {
    paint.setStyle(ck.PaintStyle.Stroke)
    paint.setStrokeWidth(width)
    paint.setColor(colorOf(ck, stroke.numbers.Color, stroke.numbers.Transparency))
    paintGradient(studio, paint, stroke, box, stroke.numbers.Color)
    canvas.drawRRect(rounded(box, radii, grow), paint)
  })
}

/** The nine parts of a sliced picture: its corners in their own size, the rest stretched. */
function drawSlices(
  { ck, canvas }: Pick<Studio, 'ck' | 'canvas'>,
  image: Image,
  object: StudioObject,
  box: Rect,
  paint: Paint
) {
  const [x1, y1, x2, y2] = object.numbers.SliceCenter
  const [scale] = object.numbers.SliceScale
  const [width, height] = [image.width(), image.height()]
  const from = { x: [0, x1, x2, width], y: [0, y1, y2, height] }
  const to = {
    x: [0, x1 * scale, box.width - (width - x2) * scale, box.width].map((x) => box.x + x),
    y: [0, y1 * scale, box.height - (height - y2) * scale, box.height].map((y) => box.y + y)
  }
  for (const column of [0, 1, 2])
    for (const row of [0, 1, 2]) {
      const part = ({ x, y }: { x: number[]; y: number[] }) =>
        ck.LTRBRect(x[column], y[row], x[column + 1], y[row + 1])
      canvas.drawImageRectOptions(
        image,
        part(from),
        part(to),
        ck.FilterMode.Linear,
        ck.MipmapMode.Linear,
        paint
      )
    }
}

function drawPicture({ ck, canvas, pictures }: Studio, object: StudioObject, box: Rect) {
  const bytes = expectDefined(pictures.get(object.picture ?? ''), `picture ${object.picture}`)
  const image = expectDefined(ck.MakeImageFromEncoded(bytes), 'the decoded picture')
  withPaint(ck, (paint) => {
    paint.setColor(colorOf(ck, undefined, object.numbers.ImageTransparency))
    if (object.numbers.ScaleType[0] === 1) {
      drawSlices({ ck, canvas }, image, object, box, paint)
      return
    }
    canvas.drawImageRectCubic(
      image,
      ck.XYWHRect(0, 0, image.width(), image.height()),
      ck.XYWHRect(box.x, box.y, box.width, box.height),
      1 / 3,
      1 / 3,
      paint
    )
  })
  image.delete()
}

function drawObject(studio: Studio, object: StudioObject) {
  const { ck, canvas } = studio
  const box = expectDefined(studio.boxes.get(object), `the box of ${object.name}`)
  const radii = radiiOf(object, box)
  const shadows = object.children
    .filter(({ className }) => className === 'UIShadow')
    .toSorted((a, b) => a.numbers.ZIndex[0] - b.numbers.ZIndex[0])
  const inset = (shadow: StudioObject) => shadow.texts.Inset === 'true'
  canvas.save()
  // Roblox turns an object about its middle, whatever its anchor.
  const [turn] = object.numbers.Rotation ?? [0]
  canvas.rotate(turn, box.x + box.width / 2, box.y + box.height / 2)
  const group = object.className === 'CanvasGroup'
  if (group) {
    const paint = new ck.Paint()
    paint.setAlphaf(1 - (object.numbers.GroupTransparency?.[0] ?? 0))
    canvas.saveLayer(paint)
    paint.delete()
  }
  for (const shadow of shadows) if (!inset(shadow)) drawShadow(studio, shadow, box, radii)
  if (object.className !== 'ScreenGui') drawBackground(studio, object, box, radii)
  for (const shadow of shadows) if (inset(shadow)) drawShadow(studio, shadow, box, radii)
  if (object.className === 'ImageLabel' || object.className === 'ImageButton')
    drawPicture(studio, object, box)
  const stroke = modifier(object, 'UIStroke')
  if (stroke) drawStroke(studio, stroke, box, radii)
  if (group || object.texts.ClipsDescendants === 'true')
    canvas.clipRect(
      ck.LTRBRect(box.x, box.y, box.x + box.width, box.y + box.height),
      ck.ClipOp.Intersect,
      true
    )
  for (const child of drawnChildren(object)) drawObject(studio, child)
  if (group) canvas.restore()
  canvas.restore()
}

/** The model on a see-through screen of `width` by `height`, as unpremultiplied RGBA. */
export function drawModel(
  ck: CanvasKit,
  gui: StudioObject,
  pictures: ReadonlyMap<string, Uint8Array>,
  width: number,
  height: number
): Uint8Array {
  const surface = expectDefined(ck.MakeSurface(width, height), 'a surface')
  const canvas = surface.getCanvas()
  canvas.clear(ck.TRANSPARENT)
  drawObject({ ck, canvas, boxes: layOut(gui, width, height), pictures }, gui)
  surface.flush()
  const image = surface.makeImageSnapshot()
  const pixels = image.readPixels(0, 0, {
    width,
    height,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB
  })
  image.delete()
  surface.delete()
  if (!(pixels instanceof Uint8Array)) throw new Error('The drawn screen cannot be read')
  return pixels
}
