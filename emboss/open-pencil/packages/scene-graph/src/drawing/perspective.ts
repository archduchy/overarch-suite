import type { Rect, Vector } from '../primitives'
import type { VectorNetwork } from '../types'
import { smoothPath, type PathPoint } from './curve'

/** A place in a scene: `x` to the right, `y` up from the ground, `z` away from who looks. */
export interface Place3D extends Vector {
  z: number
}

export interface PerspectiveView {
  /** The part of the page the view fills. */
  frame: Rect
  /** Where the horizon lies, as a share of the frame's height from its top. */
  horizon: number
  /** How high the eye is over the ground, and how far from the middle of the scene. */
  eyeHeight: number
  distance: number
  /** How far the scene is turned, in degrees; and how far down the eye looks. */
  turn: number
  tilt: number
  /** How wide the view is, in degrees. */
  lens: number
}

export const SOLIDS = ['BOX', 'WEDGE', 'CYLINDER', 'CONE', 'SPHERE'] as const

export interface Solid {
  shape: (typeof SOLIDS)[number]
  /** The middle of its underside. */
  at: Place3D
  width: number
  height: number
  depth: number
  turn: number
}

/** A side of a solid as it shows: its outline, and how light it is, 0 to 1. */
export interface SolidSide {
  outline: VectorNetwork
  light: number
}

export interface DrawnSolid {
  /** The sides that face the eye, the farthest first. */
  sides: SolidSide[]
  /** The outlines of the sides that face away. */
  hidden: VectorNetwork[]
  /** The solid's own corners: its underside from the front left on, then its top alike. */
  corners: Vector[]
  /** How far its middle is from the eye. */
  away: number
}

export interface Projection {
  /** Where a place shows, or null for one behind the eye. */
  point: (place: Place3D) => Vector | null
  /** Where lines that run this way seem to end, or null when they stay side by side. */
  vanishing: (way: Place3D) => Vector | null
  /** A place as the eye has it: right, up, and away. */
  seen: (place: Place3D) => Place3D
  horizon: number
}

const radians = (degrees: number) => (degrees * Math.PI) / 180

/** Closer than this, as a share of the distance, a place counts as behind the eye. */
const NEAR = 0.04

/** Points round the outline of something round. */
const ROUND = 36

function turnedBy({ x, y, z }: Place3D, degrees: number): Place3D {
  const [cos, sin] = [Math.cos(radians(degrees)), Math.sin(radians(degrees))]
  return { x: x * cos + z * sin, y, z: z * cos - x * sin }
}

export function projection(view: PerspectiveView): Projection {
  const { frame, distance, eyeHeight, turn, tilt, lens } = view
  const focal = frame.width / 2 / Math.tan(radians(lens) / 2)
  const [cos, sin] = [Math.cos(radians(tilt)), Math.sin(radians(tilt))]
  const horizon = frame.y + frame.height * view.horizon
  const middle = { x: frame.x + frame.width / 2, y: horizon + focal * Math.tan(radians(tilt)) }
  const looked = ({ x, y, z }: Place3D): Place3D => ({
    x,
    y: y * cos + z * sin,
    z: z * cos - y * sin
  })
  const shown = ({ x, y, z }: Place3D): Vector => ({
    x: middle.x + (focal * x) / z,
    y: middle.y - (focal * y) / z
  })
  const seen = (place: Place3D) => {
    const { x, y, z } = turnedBy(place, turn)
    return looked({ x, y: y - eyeHeight, z: z + distance })
  }
  return {
    horizon,
    seen,
    point: (place) => {
      const at = seen(place)
      return at.z > distance * NEAR ? shown(at) : null
    },
    vanishing: (way) => {
      const along = looked(turnedBy(way, turn))
      return Math.abs(along.z) < 1e-4 ? null : shown(along)
    }
  }
}

const minus = (a: Place3D, b: Place3D): Place3D => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })

const dot = (a: Place3D, b: Place3D) => a.x * b.x + a.y * b.y + a.z * b.z

const cross = (a: Place3D, b: Place3D): Place3D => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x
})

function unit(way: Place3D): Place3D {
  const length = Math.sqrt(dot(way, way)) || 1
  return { x: way.x / length, y: way.y / length, z: way.z / length }
}

/** The corners of a box, underside first, each from the front left and on to its right. */
const BOX_SIDES = [
  [3, 2, 1, 0],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [1, 2, 6, 5],
  [2, 3, 7, 6],
  [3, 0, 4, 7]
]
/** A roof: the same underside, and a ridge from the front to the back. */
const WEDGE_SIDES = [
  [3, 2, 1, 0],
  [0, 1, 4],
  [1, 2, 5, 4],
  [2, 3, 5],
  [3, 0, 4, 5]
]

function placer({ at, turn }: Solid) {
  return (x: number, y: number, z: number): Place3D => {
    const turned = turnedBy({ x, y, z }, turn)
    return { x: at.x + turned.x, y: at.y + y, z: at.z + turned.z }
  }
}

function cornersOf(solid: Solid): Place3D[] {
  const [half, deep] = [solid.width / 2, solid.depth / 2]
  const place = placer(solid)
  const ring = (y: number) => [
    place(-half, y, -deep),
    place(half, y, -deep),
    place(half, y, deep),
    place(-half, y, deep)
  ]
  if (solid.shape === 'WEDGE')
    return [...ring(0), place(0, solid.height, -deep), place(0, solid.height, deep)]
  return [...ring(0), ...ring(solid.height)]
}

/** The middle of the light: from above, in front, and one side. */
function lightOf(normal: Place3D, light: Place3D): number {
  return 0.5 + 0.5 * dot(unit(normal), unit(light))
}

const sharp = (points: readonly Vector[]): VectorNetwork =>
  smoothPath(
    points.map(({ x, y }) => ({ x, y, corner: true })),
    true
  )

function shownAll(view: Projection, places: readonly Place3D[]): Vector[] | null {
  const points: Vector[] = []
  for (const place of places) {
    const point = view.point(place)
    if (!point) return null
    points.push(point)
  }
  return points
}

/** Whether an outline runs clockwise on the page, where `y` goes down. */
function clockwise(points: readonly Vector[]): boolean {
  let area = 0
  for (const [index, { x, y }] of points.entries()) {
    const next = points[(index + 1) % points.length]
    area += x * next.y - next.x * y
  }
  return area > 0
}

function flatSided(
  corners: readonly Place3D[],
  shown: readonly Vector[],
  sides: readonly number[][],
  light: Place3D
): Pick<DrawnSolid, 'sides' | 'hidden'> {
  const drawn: SolidSide[] = []
  const hidden: VectorNetwork[] = []
  const middle = unit(light)
  for (const side of sides) {
    const outline = side.map((index) => shown[index])
    if (clockwise(outline)) {
      hidden.push(sharp(outline))
      continue
    }
    const [a, b, c] = side.map((index) => corners[index])
    const normal = cross(minus(c, a), minus(b, a))
    drawn.push({ outline: sharp(outline), light: lightOf(normal, middle) })
  }
  return { sides: drawn, hidden }
}

/** The outline round `points`, clockwise from the left, which bends as they do. */
function outlineRound(points: readonly Vector[]): PathPoint[] {
  const sorted = points.toSorted((a, b) => a.x - b.x || a.y - b.y)
  const half = (from: readonly Vector[]) => {
    const kept: Vector[] = []
    for (const point of from) {
      while (kept.length > 1) {
        const [a, b] = [kept[kept.length - 2], kept[kept.length - 1]]
        if ((b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x) > 0) break
        kept.pop()
      }
      kept.push(point)
    }
    return kept.slice(0, -1)
  }
  return [...half(sorted), ...half(sorted.toReversed())]
}

/** An outline whose long straight stretches, as a cylinder's sides are, stay straight. */
function withStraightSides(points: readonly PathPoint[]): VectorNetwork {
  const lengths = points.map((point, index) => {
    const next = points[(index + 1) % points.length]
    return Math.hypot(next.x - point.x, next.y - point.y)
  })
  const typical = lengths.toSorted((a, b) => a - b)[Math.floor(lengths.length / 2)]
  return smoothPath(
    points.map((point, index) => {
      const before = lengths[(index + points.length - 1) % points.length]
      return { ...point, corner: Math.max(before, lengths[index]) > typical * 2.5 }
    }),
    true
  )
}

function ringOf(solid: Solid, y: number, scale = 1): Place3D[] {
  const place = placer(solid)
  return Array.from({ length: ROUND }, (_, index) => {
    const angle = (index / ROUND) * 2 * Math.PI
    return place(
      (Math.cos(angle) * solid.width * scale) / 2,
      y,
      (Math.sin(angle) * solid.depth * scale) / 2
    )
  })
}

/** Every third point is enough for a curve as even as a circle in perspective. */
const curveThrough = (points: readonly Vector[]) =>
  smoothPath(
    points.filter((_, index) => index % 3 === 0),
    true
  )

const SIDE_LIGHT = 0.52

function roundSided(
  view: Projection,
  solid: Solid,
  eyeHeight: number
): Pick<DrawnSolid, 'sides' | 'hidden'> | null {
  const under = shownAll(view, ringOf(solid, 0))
  const seesUnder = eyeHeight < solid.at.y
  if (solid.shape === 'SPHERE') return ballSided(view, solid)
  if (!under) return null
  const underSide = { outline: curveThrough(under), light: 0.15 }
  const [below, hidden] = seesUnder ? [[underSide], []] : [[], [underSide.outline]]
  if (solid.shape === 'CONE') {
    const tip = view.point({ ...solid.at, y: solid.at.y + solid.height })
    if (!tip) return null
    const round = outlineRound([...under, tip]).map((point) => ({
      ...point,
      corner: point.x === tip.x && point.y === tip.y
    }))
    const body = { outline: withTip(round), light: SIDE_LIGHT }
    return { sides: [body, ...below], hidden }
  }
  const over = shownAll(view, ringOf(solid, solid.height))
  if (!over) return null
  const body = { outline: withStraightSides(outlineRound([...under, ...over])), light: SIDE_LIGHT }
  const top = curveThrough(over)
  const seesTop = eyeHeight > solid.at.y + solid.height
  return {
    sides: [body, ...(seesTop ? [{ outline: top, light: 0.95 }] : below)],
    hidden: seesTop ? hidden : [...hidden, top]
  }
}

/** The outline of a cone: straight to its tip, round at its foot. */
function withTip(points: readonly PathPoint[]): VectorNetwork {
  const tip = points.findIndex(({ corner }) => corner)
  const count = points.length
  return smoothPath(
    points.map((point, index) => ({
      ...point,
      corner:
        tip !== -1 &&
        (index === tip || index === (tip + 1) % count || index === (tip + count - 1) % count)
    })),
    true
  )
}

/** A ball, or an egg: the outline round rings of it at many heights. */
function ballSided(view: Projection, solid: Solid): Pick<DrawnSolid, 'sides' | 'hidden'> | null {
  const points: Vector[] = []
  for (let level = 1; level < ROUND; level++) {
    const angle = (level / ROUND) * Math.PI
    const y = ((1 - Math.cos(angle)) / 2) * solid.height
    const ring = shownAll(view, ringOf(solid, y, Math.sin(angle)))
    if (!ring) return null
    for (const point of ring) points.push(point)
  }
  const outline = outlineRound(points)
  const step = Math.max(1, Math.floor(outline.length / 12))
  return {
    sides: [
      {
        outline: smoothPath(
          outline.filter((_, index) => index % step === 0),
          true
        ),
        light: 0.7
      }
    ],
    hidden: []
  }
}

/** A solid as `view` shows it, or null when part of it is behind the eye. */
export function drawnSolid(
  view: Projection,
  solid: Solid,
  { eyeHeight }: PerspectiveView,
  light: Place3D
): DrawnSolid | null {
  const places = cornersOf(solid)
  const corners = shownAll(view, places)
  if (!corners) return null
  const flat = solid.shape === 'BOX' || solid.shape === 'WEDGE'
  const sided = flat
    ? flatSided(places, corners, solid.shape === 'BOX' ? BOX_SIDES : WEDGE_SIDES, light)
    : roundSided(view, solid, eyeHeight)
  if (!sided) return null
  const { x, y, z } = view.seen({ ...solid.at, y: solid.at.y + solid.height / 2 })
  return { ...sided, corners, away: Math.hypot(x, y, z) }
}

/** The part of a line inside `frame`, or null when it passes it by. */
function insideFrame([a, b]: [Vector, Vector], frame: Rect): [Vector, Vector] | null {
  let [from, to] = [0, 1]
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const walls = [
    [-dx, a.x - frame.x],
    [dx, frame.x + frame.width - a.x],
    [-dy, a.y - frame.y],
    [dy, frame.y + frame.height - a.y]
  ]
  for (const [toWall, room] of walls) {
    if (toWall === 0 && room < 0) return null
    if (toWall < 0) from = Math.max(from, room / toWall)
    if (toWall > 0) to = Math.min(to, room / toWall)
  }
  if (from >= to) return null
  const at = (share: number): Vector => ({ x: a.x + dx * share, y: a.y + dy * share })
  return [at(from), at(to)]
}

/** Lines on the ground every `step`, `reach` to each side of the middle, as far as they show. */
export function groundLines(
  view: Projection,
  frame: Rect,
  reach: number,
  step: number
): [Vector, Vector][] {
  const lines: [Vector, Vector][] = []
  const count = Math.floor(reach / step)
  for (let index = -count; index <= count; index++) {
    const at = index * step
    const ends: [Place3D, Place3D][] = [
      [
        { x: at, y: 0, z: -reach },
        { x: at, y: 0, z: reach }
      ],
      [
        { x: -reach, y: 0, z: at },
        { x: reach, y: 0, z: at }
      ]
    ]
    for (const line of ends) {
      const seen = shownPart(view, line)
      const shown = seen && insideFrame(seen, frame)
      if (shown) lines.push(shown)
    }
  }
  return lines
}

/** The part of a line in front of the eye, found by halving. */
function shownPart(view: Projection, [from, to]: [Place3D, Place3D]): [Vector, Vector] | null {
  const [first, last] = [view.point(from), view.point(to)]
  if (first && last) return [first, last]
  if (!first && !last) return null
  let [seen, unseen] = first ? [from, to] : [to, from]
  for (let step = 0; step < 24; step++) {
    const middle = { x: (seen.x + unseen.x) / 2, y: 0, z: (seen.z + unseen.z) / 2 }
    if (view.point(middle)) seen = middle
    else unseen = middle
  }
  const end = view.point(seen)
  const start = first ?? last
  return start && end ? [start, end] : null
}
