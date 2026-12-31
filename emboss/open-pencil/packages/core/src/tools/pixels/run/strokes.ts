import type * as v from 'valibot'

import {
  SmudgeStroke,
  Stroke,
  applyEdit,
  bristleStroke,
  smudgeSettings,
  tipFromPicture,
  tipStroke,
  type Brush,
  type Mask,
  type PictureTip,
  type TileEdit,
  type TileGrid
} from '@open-pencil/pixels'
import { partOfCubic, seededRandom, smoothPath } from '@open-pencil/scene-graph/drawing'

import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import { exportBounds } from '#core/io/formats/raster/area'
import { decodePicture } from '#core/pixels/decode'
import { pictureFillOf } from '#core/pixels/placement'
import {
  MAX_COORDINATE,
  MAX_DABS,
  MAX_DAB_PIXELS,
  MAX_MARK_PIXELS,
  MAX_POINTS,
  MAX_TIP_SIDE
} from '#core/tools/pixels/limits'
import type { paintInputSchema } from '#core/tools/pixels/schema'
import { NodeNotFoundError, ToolRefusedError } from '#core/tools/schema'

import { needed, paintColor } from './target'

type Args = v.InferOutput<typeof paintInputSchema>
type Point = [x: number, y: number, pressure: number, speed: number, held?: number]

/** Pixels between two points a smooth stroke is drawn through. */
const SMOOTH_STEP = 3

function mixed(from: number, to: number, share: number): number
function mixed(from: number | undefined, to: number | undefined, share: number): number | undefined
function mixed(from: number | undefined, to: number | undefined, share: number) {
  return from === undefined || to === undefined ? undefined : from + (to - from) * share
}

/** The points of a smooth curve through `points`. */
function smoothed(points: readonly Point[]): Point[] {
  const places = points.filter(
    ([x, y], index) => index === 0 || x !== points[index - 1][0] || y !== points[index - 1][1]
  )
  if (places.length < 3) return places
  const { vertices, segments } = smoothPath(places.map(([x, y]) => ({ x, y })))
  const [first] = places
  const drawn: Point[] = [first]
  for (const [index, { start, end, tangentStart, tangentEnd }] of segments.entries()) {
    const [from, to] = [vertices[start], vertices[end]]
    const curve = {
      p0: from,
      p1: { x: from.x + tangentStart.x, y: from.y + tangentStart.y },
      p2: { x: to.x + tangentEnd.x, y: to.y + tangentEnd.y },
      p3: to
    }
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / SMOOTH_STEP)
    const [before, after] = [places[index], places[index + 1]]
    for (let step = 1; step <= steps; step++) {
      const share = step / steps
      const { x, y } = partOfCubic(curve, 0, share).p3
      const [pressure, speed] = [
        mixed(before[2], after[2], share),
        mixed(before[3], after[3], share)
      ]
      drawn.push([x, y, pressure, speed, mixed(before[4], after[4], share)])
    }
  }
  return drawn
}

function pointOf([x, y, pressure = 1, speed = 0, held]: readonly number[]): Point {
  const inside = (value: number) => value >= 0 && value <= 1
  if (
    Math.max(Math.abs(x), Math.abs(y)) > MAX_COORDINATE ||
    !inside(pressure) ||
    !inside(speed) ||
    Math.abs(held ?? 0) > 360
  ) {
    throw new ToolRefusedError(
      `A point is [x, y, pressure, speed, angle]: x and y within ±${MAX_COORDINATE}, ` +
        'pressure and speed 0 to 1, angle -360 to 360; what comes after y may be left out.'
    )
  }
  return [x, y, pressure, speed, held]
}

/** Writes each held angle within half a turn of the one before, so the brush turns the short way. */
function turnedTheShortWay(points: Point[]): void {
  const held = points.filter((point) => point[4] !== undefined).length
  if (held > 0 && held < points.length)
    throw new ToolRefusedError('Give every point of a stroke an angle, or none.')
  for (const [index, point] of points.entries()) {
    const before = points[index - 1]?.[4]
    if (before === undefined || point[4] === undefined) continue
    point[4] -= 360 * Math.round((point[4] - before) / 360)
  }
}

function strokesOf(args: Args): Point[][] {
  const strokes = needed(args.strokes, 'strokes', args.action)
  let total = 0
  return strokes.map(({ points }) => {
    total += points.length
    if (total > MAX_POINTS) {
      throw new ToolRefusedError(`At most ${MAX_POINTS} points in one call; split the strokes.`)
    }
    const drawn = points.map(pointOf)
    if (!args.bristles && drawn.some(([, , , speed, held]) => speed > 0 || held !== undefined))
      throw new ToolRefusedError('The speed and angle of a point are for a brush with bristles.')
    turnedTheShortWay(drawn)
    return args.smooth ? smoothed(drawn) : drawn
  })
}

/** Refuses strokes that would take far too long, before anything is drawn. */
function checkWork(strokes: readonly Point[][], brush: Brush, most = MAX_DAB_PIXELS): void {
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
  if (dabs > MAX_DABS || pixels > most) {
    throw new ToolRefusedError(
      'That is too much to draw in one call: use shorter strokes, a smaller brush, or more spacing.'
    )
  }
}

const penPoints = (points: readonly Point[]) =>
  points.map(([x, y, pressure, speed, held]) => ({ x, y, pressure, speed, held }))

/** The layer `id` as a brush tip: its shape, drawn small enough for one. */
export async function tipOf(figma: FigmaAPI, id: string): Promise<PictureTip> {
  const graph = graphOf(figma)
  const node = graph.getNode(id)
  if (!node) throw new NodeNotFoundError(id)
  const bounds = exportBounds(graph, [id])
  if (!bounds || !figma.exportImage)
    throw new ToolRefusedError(`"${node.name}" shows nothing to make a tip from.`)
  const longest = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY)
  const bytes = await figma.exportImage([id], {
    scale: Math.min(4, MAX_TIP_SIDE / longest),
    format: 'PNG',
    pageId: graph.pageOf(id) ?? undefined
  })
  const pixels = bytes && (await decodePicture(bytes, null))
  if (!pixels) throw new ToolRefusedError(`"${node.name}" could not be drawn as a tip.`)
  return tipFromPicture(pixels, pictureFillOf(node) !== null)
}

type StrokeDrawer = (grid: TileGrid, points: Point[]) => TileEdit

function bristleDrawer(
  args: Args,
  strokes: readonly Point[][],
  brush: Brush,
  selection: Mask | null
): StrokeDrawer {
  const { count, colors, dry } = args.bristles ?? { dry: 0 }
  const hairs = count ?? Math.min(90, Math.max(5, Math.round(brush.size / 1.6)))
  let length = 0
  for (const points of strokes)
    for (const [index, [x, y]] of points.entries()) {
      const [fromX, fromY] = points[Math.max(0, index - 1)]
      length += Math.hypot(x - fromX, y - fromY)
    }
  const wide = brush.size / hairs + 3
  if (length * hairs * wide * wide > MAX_MARK_PIXELS)
    throw new ToolRefusedError(
      'That is too much to draw in one call: use shorter strokes or fewer bristles.'
    )
  const bristles = {
    count: hairs,
    colors: colors?.map((color) => paintColor(color, 'bristles').rgb) ?? [brush.color],
    dry,
    held: args.angle,
    random: seededRandom(args.seed)
  }
  return (grid, points) => bristleStroke(grid, brush, bristles, penPoints(points), selection)
}

function drawerOf(
  args: Args,
  strokes: readonly Point[][],
  brush: Brush,
  selection: Mask | null,
  tip: PictureTip | null
): StrokeDrawer {
  if (args.bristles) return bristleDrawer(args, strokes, brush, selection)
  if (tip && args.tip) {
    checkWork(strokes, brush, MAX_MARK_PIXELS)
    const stray = { ...args.tip, random: seededRandom(args.seed) }
    return (grid, points) => tipStroke(grid, brush, tip, stray, penPoints(points), selection)
  }
  checkWork(strokes, brush)
  return (grid, points) => {
    const stroke = new Stroke(grid, brush, selection)
    for (const [x, y, pressure] of points) stroke.add(x, y, pressure)
    return stroke.finish()
  }
}

const drawnInTurn = (strokes: readonly Point[][], draw: StrokeDrawer) => (grid: TileGrid) =>
  strokes.map((points) => {
    const edit = draw(grid, points)
    // The next stroke draws over this one.
    applyEdit(grid, edit, 'redo')
    return edit
  })

export function strokeChange(args: Args, selection: Mask | null, tip: PictureTip | null) {
  if (args.bristles && args.tip)
    throw new ToolRefusedError('A brush has bristles or a tip of its own, not both.')
  const strokes = strokesOf(args)
  const named = args.color ?? args.bristles?.colors?.[0]
  const color = args.erase ? null : paintColor(named, 'stroke')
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
    angle: args.angle,
    roundness: args.roundness,
    pressureSize: args.pressure_size,
    pressureOpacity: args.pressure_opacity
  }
  return drawnInTurn(strokes, drawerOf(args, strokes, brush, selection, tip))
}

/** Pushes colour along like a finger in wet paint. */
export function smudgeChange(args: Args, selection: Mask | null) {
  if (args.erase || args.color !== undefined)
    throw new ToolRefusedError('"smudge" takes its colours from the picture: no color, no erase.')
  const strokes = strokesOf(args)
  const { size, hardness, flow, opacity } = args
  const tip = {
    size,
    hardness,
    flow,
    opacity,
    spacing: Math.min(args.spacing, 1 / size),
    lockAlpha: args.lock_alpha,
    angle: args.angle,
    roundness: args.roundness,
    pressureSize: args.pressure_size,
    pressureOpacity: args.pressure_opacity
  }
  checkWork(strokes, { ...tip, spacing: Math.max(1 / 128, 1 / size), color: [0, 0, 0] })
  const settings = smudgeSettings({ strength: args.strength })
  return drawnInTurn(strokes, (grid, points) => {
    const stroke = new SmudgeStroke(grid, tip, settings, { selection })
    for (const [x, y, pressure] of points) stroke.add(x, y, pressure)
    return stroke.finish()
  })
}
