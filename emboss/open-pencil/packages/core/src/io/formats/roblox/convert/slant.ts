import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import Matrix from '@open-pencil/scene-graph/matrix'
import { shapeOutline } from '@open-pencil/scene-graph/outline'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import {
  float,
  item,
  token,
  type RobloxItem,
  type SequenceStop
} from '#core/io/formats/roblox/file/values'
import { gradientReach, WHITE } from '#core/io/formats/roblox/look/gradient'

import { flatColor, plainStroke, shownPaints } from './paint'
import { rectOf } from './place'

/** How far a corner may lie from a straight side, in design pixels. */
const STRAIGHT = 0.05
const FLATTENING = 0.02
const MOST_CORNERS = 6
/** The least room between two stops of a Roblox sequence. */
const HARD_EDGE = 0.001
const QUARTER = 90

/** A box and the gradient that cuts it along one or two parallel lines. */
export interface SlantedBox {
  box: Rect
  /** Clockwise about the box's middle, in degrees. */
  rotation: number
  /** The cut's direction in the box's own axes, in degrees. */
  direction: number
  /** How many times further the gradient runs than from side to side. */
  scale: number
  /** Where along the gradient the shape begins and ends. */
  from: number
  to: number
}

interface Cut {
  direction: Vector
  /** The furthest the shape reaches along the direction. */
  most: number
}

const cross = (a: Vector, b: Vector) => a.x * b.y - a.y * b.x
const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y
const minus = (a: Vector, b: Vector): Vector => ({ x: a.x - b.x, y: a.y - b.y })

function turned({ x, y }: Vector, degrees: number): Vector {
  const angle = (degrees * Math.PI) / 180
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  return { x: x * cos - y * sin, y: x * sin + y * cos }
}

/** The corners of a contour without the points along its sides; null when it is not convex. */
function cornersOf(contour: readonly Vector[]): Vector[] | null {
  const points = contour.filter((point, index) => {
    const before = contour.at(index - 1) ?? point
    return Math.hypot(point.x - before.x, point.y - before.y) > STRAIGHT
  })
  const corners = points.filter((point, index) => {
    const before = points.at(index - 1) ?? point
    const across = minus(points[(index + 1) % points.length], before)
    return Math.abs(cross(across, minus(point, before))) > STRAIGHT * Math.hypot(across.x, across.y)
  })
  if (corners.length < 3 || corners.length > MOST_CORNERS) return null
  const turns = corners.map((point, index) =>
    Math.sign(
      cross(
        minus(point, corners.at(index - 1) ?? point),
        minus(corners[(index + 1) % corners.length], point)
      )
    )
  )
  return turns.every((turn) => turn === turns[0]) ? corners : null
}

function boundsOf(points: readonly Vector[]): Rect {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const { x, y } of points) {
    bounds.minX = Math.min(bounds.minX, x)
    bounds.minY = Math.min(bounds.minY, y)
    bounds.maxX = Math.max(bounds.maxX, x)
    bounds.maxY = Math.max(bounds.maxY, y)
  }
  return rectOf(bounds)
}

/** The sides of the shape that are not sides of its box, each with its way out of the shape. */
function cutsOf(corners: readonly Vector[], box: Rect): Cut[] {
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const cuts: Cut[] = []
  for (const [index, start] of corners.entries()) {
    const end = corners[(index + 1) % corners.length]
    const along = minus(end, start)
    if (Math.abs(along.x) < STRAIGHT || Math.abs(along.y) < STRAIGHT) continue
    const length = Math.hypot(along.x, along.y)
    const out = { x: along.y / length, y: -along.x / length }
    const inside = corners.reduce(
      (least, corner) => Math.min(least, dot(minus(corner, start), out)),
      0
    )
    const direction = inside < -STRAIGHT ? out : { x: -out.x, y: -out.y }
    cuts.push({ direction, most: dot(minus(start, middle), direction) })
  }
  return cuts
}

/** A convex shape in a box turned by `rotation`, where one gradient can cut it out. */
function cutAt(corners: readonly Vector[], rotation: number): SlantedBox | null {
  const upright = corners.map((corner) => turned(corner, -rotation))
  const box = boundsOf(upright)
  if (box.width <= STRAIGHT || box.height <= STRAIGHT) return null
  const cuts = cutsOf(upright, box)
  if (cuts.length > 2) return null
  const middle = turned({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, rotation)
  const placed = {
    box: { ...box, x: middle.x - box.width / 2, y: middle.y - box.height / 2 },
    rotation
  }
  if (cuts.length === 0) return { ...placed, direction: 0, scale: 1, from: 0, to: 1 }
  const [first, second] = cuts
  // Two cuts have to face away from each other, as a gradient runs one way only.
  const span = Math.max(box.width, box.height)
  if (cuts.length === 2) {
    const apart = Math.abs(cross(first.direction, second.direction)) * span
    if (apart > STRAIGHT || dot(first.direction, second.direction) > 0) return null
  }
  const { side, corner } = gradientReach(box, first.direction)
  const least = cuts.length === 2 ? -second.most : null
  const furthest = Math.max(Math.abs(first.most), Math.abs(least ?? 0))
  // Past its ends a gradient keeps its last colour, so it only has to reach the cuts.
  const half = furthest < side * (1 - 2 * HARD_EDGE) ? side : corner * (1 + 4 * HARD_EDGE)
  const at = (reach: number) => 0.5 + reach / (2 * half)
  return {
    ...placed,
    direction: (Math.atan2(first.direction.y, first.direction.x) * 180) / Math.PI,
    scale: half / side,
    from: least === null ? 0 : at(least),
    to: at(first.most)
  }
}

/**
 * A plain shape with straight sides as a box one gradient cuts, such as a slanted tab, a ribbon's
 * end, or half a square; null for one Roblox needs a picture for.
 */
export function slantedBox(graph: SceneGraph, node: SceneNode): SlantedBox | null {
  const paints = shownPaints(node.fills)
  const plain =
    paints.length > 0 &&
    flatColor(paints) !== null &&
    plainStroke(node) === 'none' &&
    node.effects.every((effect) => !effect.visible)
  if (!plain) return null
  const areas = shapeOutline(node, FLATTENING)?.areas ?? []
  if (areas.length !== 1 || areas[0].contours.length !== 1) return null
  const world = getWorldMatrix(node, graph)
  const corners = cornersOf(areas[0].contours[0].map((point) => Matrix.mapPoint(world, point)))
  if (!corners) return null
  const sides = corners.map((corner, index) => {
    const { x, y } = minus(corners[(index + 1) % corners.length], corner)
    const degrees = (Math.atan2(y, x) * 180) / Math.PI
    return degrees - Math.round(degrees / QUARTER) * QUARTER
  })
  for (const rotation of [0, ...sides]) {
    const cut = cutAt(corners, rotation)
    if (cut) return cut
  }
  return null
}

/** The gradient that shows the box between its cuts alone; none for a box without a cut. */
export function cutGradient({ direction, scale, from, to }: SlantedBox, opacity: number) {
  const stops: SequenceStop<number>[] = []
  const [hidden, shown] = [1, 1 - opacity]
  if (from > 0) stops.push({ at: 0, value: hidden }, { at: from - HARD_EDGE, value: hidden })
  stops.push({ at: from, value: shown }, { at: to, value: shown })
  if (to < 1) stops.push({ at: to + HARD_EDGE, value: hidden }, { at: 1, value: hidden })
  const modifiers: RobloxItem[] = []
  if (from > 0 || to < 1)
    modifiers.push(
      item('UIGradient', {
        Color: {
          type: 'ColorSequence',
          value: [
            { at: 0, value: WHITE },
            { at: 1, value: WHITE }
          ]
        },
        Rotation: float(direction),
        ...(scale !== 1 && { Scale: float(scale) }),
        Transparency: { type: 'NumberSequence', value: stops },
        Type: token(ROBLOX_ENUMS.GradientType.Linear)
      })
    )
  return modifiers
}
