import type { AffineMatrix, Outline } from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { mapPoint } from './affine'
import type { PixelBox } from './shape'
import { BOX_HANDLES, handlePoint } from './transform-box'

type Context = CanvasRenderingContext2D

/** Dashes and gaps of the moving outline, in CSS pixels. */
export const DASH = 4
const HANDLE = 8
const LIGHT = '#fff'
const DARK = '#000'

/** Traces `points` onto the path as one line. */
function trace(path: Path2D | Context, points: readonly Vector[], closed: boolean): void {
  points.forEach(({ x, y }, i) => (i === 0 ? path.moveTo(x, y) : path.lineTo(x, y)))
  if (closed) path.closePath()
}

/** The edge of a selection as a path in pixels of the picture. */
export function outlinePath({ points, starts }: Outline): Path2D {
  const path = new Path2D()
  for (let line = 0; line + 1 < starts.length; line++) {
    for (let corner = starts[line]; corner < starts[line + 1]; corner++) {
      const x = points[corner * 2]
      const y = points[corner * 2 + 1]
      if (corner === starts[line]) path.moveTo(x, y)
      else path.lineTo(x, y)
    }
    path.closePath()
  }
  return path
}

/** A path in pixels of the picture, laid out on screen, so its line keeps one width. */
export function placedPath(path: Path2D, matrix: AffineMatrix): Path2D {
  const out = new Path2D()
  out.addPath(path, new DOMMatrix([...matrix]))
  return out
}

/** Black and white dashes that show on every picture; `shift` moves them along. */
export function drawDashes(ctx: Context, path: Path2D, shift: number): void {
  ctx.save()
  ctx.lineWidth = 1
  ctx.strokeStyle = LIGHT
  ctx.stroke(path)
  ctx.strokeStyle = DARK
  ctx.setLineDash([DASH, DASH])
  ctx.lineDashOffset = -shift
  ctx.stroke(path)
  ctx.restore()
}

/** A thin dark line with a light rim, which shows on light and dark pictures alike. */
export function drawLine(ctx: Context, points: readonly Vector[], closed = false): void {
  const path = new Path2D()
  trace(path, points, closed)
  drawRimmed(ctx, path)
}

/**
 * A line the person draws in a colour that tells it from others, dashed while it is still open.
 * With `corners` each of them shows, the one numbered `picked` filled in.
 */
export function drawColoredLine(
  ctx: Context,
  points: readonly Vector[],
  color: string,
  { closed, corners, picked = -1 }: { closed: boolean; corners: boolean; picked?: number }
): void {
  const path = new Path2D()
  trace(path, points, closed)
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineWidth = 4
  ctx.strokeStyle = 'rgb(255 255 255 / 0.85)'
  ctx.stroke(path)
  ctx.lineWidth = 2
  ctx.strokeStyle = color
  if (!closed) ctx.setLineDash([DASH * 2, DASH])
  ctx.stroke(path)
  ctx.setLineDash([])
  if (corners) {
    ctx.lineWidth = 1.5
    points.forEach(({ x, y }, i) => {
      const size = i === picked ? HANDLE + 2 : HANDLE - 2
      ctx.fillStyle = i === picked ? color : LIGHT
      ctx.fillRect(x - size / 2, y - size / 2, size, size)
      ctx.strokeRect(x - size / 2, y - size / 2, size, size)
    })
  }
  ctx.restore()
}

function drawRimmed(ctx: Context, path: Path2D): void {
  ctx.save()
  ctx.lineWidth = 3
  ctx.strokeStyle = 'rgb(255 255 255 / 0.75)'
  ctx.stroke(path)
  ctx.lineWidth = 1
  ctx.strokeStyle = DARK
  ctx.stroke(path)
  ctx.restore()
}

/** Below this many CSS pixels across, the circle alone could not be seen. */
const TINY = 5

/**
 * The edge of a brush in true size: a circle of the picture, which a stretched or turned layer
 * shows as an ellipse. A pencil covers whole pixels, so it shows as their outline. A tiny tip
 * gets a cross around it, to be found again.
 */
export function drawBrushTip(
  ctx: Context,
  matrix: AffineMatrix,
  at: Vector,
  { size, hard }: { size: number; hard: boolean }
): void {
  const [a, b, c, d] = matrix
  const path = new Path2D()
  if (hard && size < 32) {
    const whole = Math.max(1, Math.round(size))
    const shift = whole % 2 === 0 ? 0.5 : 0
    const x = Math.floor(at.x + shift) - Math.floor(whole / 2)
    const y = Math.floor(at.y + shift) - Math.floor(whole / 2)
    if (whole < 3) {
      const box = { x0: x, y0: y, x1: x + whole, y1: y + whole }
      trace(
        path,
        boxCorners(box).map((point) => mapPoint(matrix, point)),
        true
      )
    } else {
      const radius = whole / 2
      const middle = { x: x + radius, y: y + radius }
      path.addPath(circle(radius), new DOMMatrix([a, b, c, d, ...pair(mapPoint(matrix, middle))]))
    }
  } else {
    path.addPath(circle(size / 2), new DOMMatrix([a, b, c, d, ...pair(mapPoint(matrix, at))]))
  }
  drawRimmed(ctx, path)
  if (size * Math.hypot(a, b) >= TINY) return
  const { x, y } = mapPoint(matrix, at)
  const cross = new Path2D()
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1]
  ]) {
    cross.moveTo(x + dx * TINY, y + dy * TINY)
    cross.lineTo(x + dx * TINY * 2, y + dy * TINY * 2)
  }
  drawRimmed(ctx, cross)
}

const pair = ({ x, y }: Vector): [number, number] => [x, y]

function circle(radius: number): Path2D {
  const path = new Path2D()
  path.arc(0, 0, Math.max(radius, 0.01), 0, Math.PI * 2)
  return path
}

const boxCorners = ({ x0, y0, x1, y1 }: PixelBox): Vector[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 }
]

/** The box around pixels being changed, with its handles. `matrix` brings its pixels on screen. */
export function drawTransformBox(
  ctx: Context,
  box: PixelBox,
  matrix: AffineMatrix,
  color: string
): void {
  const path = new Path2D()
  trace(
    path,
    boxCorners(box).map((point) => mapPoint(matrix, point)),
    true
  )
  ctx.save()
  ctx.lineWidth = 1.5
  ctx.strokeStyle = color
  ctx.stroke(path)
  ctx.fillStyle = LIGHT
  for (const handle of BOX_HANDLES) {
    const { x, y } = mapPoint(matrix, handlePoint(box, handle))
    ctx.fillRect(x - HANDLE / 2, y - HANDLE / 2, HANDLE, HANDLE)
    ctx.strokeRect(x - HANDLE / 2, y - HANDLE / 2, HANDLE, HANDLE)
  }
  ctx.restore()
}

/** The line of a gradient being drawn, with a dot at each end. */
export function drawGradientLine(ctx: Context, from: Vector, to: Vector): void {
  drawLine(ctx, [from, to])
  for (const { x, y } of [from, to]) {
    const dot = new Path2D()
    dot.arc(x, y, HANDLE / 2, 0, Math.PI * 2)
    ctx.fillStyle = LIGHT
    ctx.fill(dot)
    drawRimmed(ctx, dot)
  }
}
