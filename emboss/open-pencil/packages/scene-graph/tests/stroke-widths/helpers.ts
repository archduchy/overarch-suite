import type { VariableWidthPoint, VectorNetwork } from '@open-pencil/scene-graph'
import type { PolygonOutlineCommand } from '@open-pencil/scene-graph/polygon'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import {
  addWidthOutline,
  type WidthOutlineOptions,
  type WidthOutlineStyle
} from '@open-pencil/scene-graph/stroke-widths'

export const STILL = { x: 0, y: 0 }

/** A path through `points`, straight from one to the next. */
export function polyline(points: [x: number, y: number][], closed = false): VectorNetwork {
  const count = closed ? points.length : points.length - 1
  return {
    vertices: points.map(([x, y]) => ({ x, y })),
    segments: Array.from({ length: count }, (_, index) => ({
      start: index,
      end: (index + 1) % points.length,
      tangentStart: STILL,
      tangentEnd: STILL
    })),
    regions: []
  }
}

/** Even width points, as wide in all as `width` stroke weights. */
export function widthPoint(position: number, width: number, segmentId = 0): VariableWidthPoint {
  return { position, ascent: width / 2, descent: width / 2, segmentId }
}

const STYLE: WidthOutlineStyle = { weight: 10, cap: 'NONE', join: 'MITER', miterLimit: 4 }

export function outlineCommands(
  network: VectorNetwork,
  points: readonly VariableWidthPoint[],
  style: Partial<WidthOutlineStyle> = {},
  options?: WidthOutlineOptions
): PolygonOutlineCommand[] {
  const commands: PolygonOutlineCommand[] = []
  addWidthOutline(
    {
      moveTo: (x, y) => commands.push({ type: 'M', x, y }),
      lineTo: (x, y) => commands.push({ type: 'L', x, y }),
      cubicTo: (x1, y1, x2, y2, x, y) => commands.push({ type: 'C', x1, y1, x2, y2, x, y }),
      close: () => commands.push({ type: 'Z' })
    },
    network,
    points,
    { ...STYLE, ...style },
    options
  )
  return commands
}

/** The contours of an outline, its curves cut into 32 lines each. */
export function contours(commands: readonly PolygonOutlineCommand[]): Vector[][] {
  const found: Vector[][] = []
  for (const command of commands) {
    if (command.type === 'M') found.push([{ x: command.x, y: command.y }])
    const contour = found.at(-1)
    const last = contour?.at(-1)
    if (!contour || !last) continue
    if (command.type === 'L') contour.push({ x: command.x, y: command.y })
    if (command.type !== 'C') continue
    for (let step = 1; step <= 32; step++) {
      const t = step / 32
      const u = 1 - t
      const mix = (a: number, b: number, c: number, d: number) =>
        u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d
      contour.push({
        x: mix(last.x, command.x1, command.x2, command.x),
        y: mix(last.y, command.y1, command.y2, command.y)
      })
    }
  }
  return found
}

/** How often the outline winds around a point: it is filled where that is not 0. */
export function winding(outline: readonly Vector[][], { x, y }: Vector): number {
  let turns = 0
  for (const contour of outline) {
    for (const [index, a] of contour.entries()) {
      const b = contour[(index + 1) % contour.length]
      if (a.y <= y === b.y <= y) continue
      const across = a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)
      if (across > x) turns += b.y > a.y ? 1 : -1
    }
  }
  return turns
}

/** How far the outline reaches from `from` along `direction` before it ends, to 0.001. */
export function reachFrom(outline: readonly Vector[][], from: Vector, direction: Vector): number {
  let inside = 0
  let outside = 1000
  const filled = (at: number) =>
    winding(outline, { x: from.x + direction.x * at, y: from.y + direction.y * at }) !== 0
  if (!filled(1e-4)) return 0
  while (outside - inside > 1e-3) {
    const middle = (inside + outside) / 2
    if (filled(middle)) inside = middle
    else outside = middle
  }
  return (inside + outside) / 2
}
