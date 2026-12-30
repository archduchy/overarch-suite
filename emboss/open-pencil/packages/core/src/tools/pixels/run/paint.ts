import type * as v from 'valibot'

import {
  Stroke,
  applyEdit,
  bucketFill,
  gradientFill,
  type Brush,
  type Mask,
  type TileEdit,
  type TileGrid
} from '@open-pencil/pixels'

import type { FigmaAPI } from '#core/figma-api'
import { MAX_COORDINATE, MAX_DABS, MAX_DAB_PIXELS, MAX_POINTS } from '#core/tools/pixels/limits'
import type { paintInputSchema } from '#core/tools/pixels/schema'
import { ToolRefusedError } from '#core/tools/schema'

import { selectionOf } from './selection'
import { changePicture, editableTarget, needed, paintColor, pixelsOf } from './target'

type Args = v.InferOutput<typeof paintInputSchema>
type Point = [x: number, y: number, pressure: number]

function strokesOf(args: Args): Point[][] {
  const strokes = needed(args.strokes, 'strokes', 'stroke')
  let total = 0
  return strokes.map(({ points }) => {
    total += points.length
    if (total > MAX_POINTS) {
      throw new ToolRefusedError(`At most ${MAX_POINTS} points in one call; split the strokes.`)
    }
    return points.map(([x, y, pressure = 1]): Point => {
      if (Math.max(Math.abs(x), Math.abs(y)) > MAX_COORDINATE || pressure < 0 || pressure > 1) {
        throw new ToolRefusedError(
          `A point is [x, y] or [x, y, pressure]: x and y within ±${MAX_COORDINATE}, ` +
            'pressure 0 to 1.'
        )
      }
      return [x, y, pressure]
    })
  })
}

/** Refuses strokes that would take far too long, before anything is drawn. */
function checkWork(strokes: readonly Point[][], brush: Brush): void {
  let dabs = 0
  let pixels = 0
  for (const points of strokes) {
    for (let i = 0; i < points.length; i++) {
      const [x, y, pressure] = points[i]
      const [fromX, fromY, fromPressure] = points[Math.max(0, i - 1)]
      const share = brush.pressureSize ? Math.min(pressure, fromPressure) : 1
      const step = brush.pencil
        ? Math.max(1, Math.floor(brush.size / 64))
        : Math.max(0.5, brush.size * share * brush.spacing)
      const count = Math.hypot(x - fromX, y - fromY) / step + 1
      dabs += count
      pixels += count * brush.size * brush.size
    }
  }
  if (dabs > MAX_DABS || pixels > MAX_DAB_PIXELS) {
    throw new ToolRefusedError(
      'That is too much to draw in one call: use shorter strokes, a smaller brush, or more spacing.'
    )
  }
}

function strokeChange(args: Args, selection: Mask | null) {
  const strokes = strokesOf(args)
  const color = args.erase ? null : paintColor(args.color, 'stroke')
  const brush: Brush = {
    color: color?.rgb ?? [0, 0, 0],
    opacity: args.opacity * (color?.alpha ?? 1),
    blend: args.blend,
    erase: args.erase,
    lockAlpha: args.lock_alpha,
    size: args.size,
    hardness: args.hardness,
    flow: args.flow,
    spacing: args.spacing,
    pencil: args.pencil,
    pressureSize: args.pressure_size
  }
  checkWork(strokes, brush)
  return (grid: TileGrid): TileEdit[] =>
    strokes.map((points) => {
      const stroke = new Stroke(grid, brush, selection)
      for (const [x, y, pressure] of points) stroke.add(x, y, pressure)
      const edit = stroke.finish()
      // The next stroke draws over this one.
      applyEdit(grid, edit, 'redo')
      return edit
    })
}

function bucketChange(args: Args, selection: Mask | null) {
  const at = needed(args.at, 'at', 'bucket')
  const color = args.erase ? null : paintColor(args.color, 'bucket')
  return (grid: TileGrid): TileEdit[] => {
    if (at.x < 0 || at.y < 0 || at.x >= grid.width || at.y >= grid.height) {
      throw new ToolRefusedError(
        `"at" is outside the picture, which is ${grid.width} × ${grid.height} pixels.`
      )
    }
    const paint = {
      color: color?.rgb ?? ([0, 0, 0] as const),
      opacity: args.opacity * (color?.alpha ?? 1),
      blend: args.blend,
      erase: args.erase,
      lockAlpha: args.lock_alpha
    }
    const options = { tolerance: args.tolerance, contiguous: args.contiguous, selection }
    return [bucketFill(grid, at.x, at.y, paint, options)]
  }
}

function gradientChange(args: Args, selection: Mask | null) {
  const from = needed(args.from, 'from', 'gradient')
  const to = needed(args.to, 'to', 'gradient')
  if (from.x === to.x && from.y === to.y) {
    throw new ToolRefusedError('"from" and "to" are the same point, so there is no gradient.')
  }
  if (args.erase) throw new ToolRefusedError('A gradient cannot erase; give stops with opacity.')
  const stops = needed(args.stops, 'stops', 'gradient').map((stop) => {
    const color = paintColor(stop.color, 'gradient')
    return { at: stop.at, color: color.rgb, alpha: stop.opacity * color.alpha }
  })
  const gradient = {
    shape: args.shape,
    from,
    to,
    stops,
    opacity: args.opacity,
    blend: args.blend,
    lockAlpha: args.lock_alpha
  }
  return (grid: TileGrid): TileEdit[] => [gradientFill(grid, gradient, selection)]
}

const CHANGES = { stroke: strokeChange, bucket: bucketChange, gradient: gradientChange }

export async function runPaint(figma: FigmaAPI, args: Args) {
  const target = editableTarget(figma, args.id)
  const size = await pixelsOf(target)
  const selection = args.use_selection
    ? selectionOf(target.graph, args.id, target.picture.hash, size)
    : null
  const change = CHANGES[args.action](args, selection)
  const { changed } = await changePicture(figma, args.id, change)
  return { id: args.id, changed, within_selection: selection !== null }
}
