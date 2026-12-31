import { TRANSPARENT } from '../constants'
import type { Color, Vector } from '../primitives'

/** A flat-coloured piece of a faceted drawing. */
export interface Facet {
  /** Its corners in order, reaching under the pieces drawn after it, so no gap shows between. */
  outline: Vector[]
  color: Color
}

type Corners = readonly number[]

const cross = (o: Vector, a: Vector, b: Vector) =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)

/** Whether `p` lies inside the circle through a triangle given counterclockwise by `cross`. */
function insideCircle(p: Vector, a: Vector, b: Vector, c: Vector): boolean {
  const [ax, ay] = [a.x - p.x, a.y - p.y]
  const [bx, by] = [b.x - p.x, b.y - p.y]
  const [cx, cy] = [c.x - p.x, c.y - p.y]
  const determinant =
    (ax * ax + ay * ay) * (bx * cy - cx * by) -
    (bx * bx + by * by) * (ax * cy - cx * ay) +
    (cx * cx + cy * cy) * (ax * by - bx * ay)
  return determinant > 0
}

/** Three points far enough around `points` that every one lies between them. */
function around(points: readonly Vector[]): Vector[] {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const { x, y } of points) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  const reach = Math.max(right - left, bottom - top, 1) * 1000
  const middle = { x: (left + right) / 2, y: (top + bottom) / 2 }
  return [
    { x: middle.x - reach, y: middle.y - reach },
    { x: middle.x + reach, y: middle.y - reach },
    { x: middle.x, y: middle.y + reach }
  ]
}

/** The triangles between `points`, as even as they get (Delaunay), as indices of their corners. */
export function trianglesBetween(points: readonly Vector[]): Corners[] {
  const all = [...points, ...around(points)]
  const count = points.length
  let triangles: [number, number, number][] = [[count, count + 1, count + 2]]
  for (let index = 0; index < count; index++) {
    const kept: typeof triangles = []
    const edges = new Map<string, [number, number]>()
    for (const triangle of triangles) {
      const [a, b, c] = triangle
      if (!insideCircle(all[index], all[a], all[b], all[c])) {
        kept.push(triangle)
        continue
      }
      for (const [from, to] of [
        [a, b],
        [b, c],
        [c, a]
      ] as const) {
        // An edge two of them share lies inside the hole they leave.
        if (!edges.delete(`${to},${from}`)) edges.set(`${from},${to}`, [from, to])
      }
    }
    for (const [from, to] of edges.values())
      if (cross(all[from], all[to], all[index]) > 0) kept.push([from, to, index])
    triangles = kept
  }
  return triangles.filter((corners) => corners.every((corner) => corner < count))
}

function averageColor(colors: readonly Color[]): Color {
  const sum = { ...TRANSPARENT }
  for (const { r, g, b, a } of colors) {
    sum.r += r
    sum.g += g
    sum.b += b
    sum.a += a
  }
  const { length } = colors
  return { r: sum.r / length, g: sum.g / length, b: sum.b / length, a: sum.a / length }
}

const edgeKey = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`)

/**
 * A drawing of flat-coloured pieces between `points`: `faces` as indices of their corners, or the
 * triangles between them. `colors` has one per face when faces are given, else one per point, and
 * each triangle takes the middle of its three.
 */
export function facets(
  points: readonly Vector[],
  colors: readonly Color[],
  faces?: readonly Corners[]
): Facet[] {
  const pieces = faces ?? trianglesBetween(points)
  const colorOf = (corners: Corners, index: number) =>
    faces ? colors[index] : averageColor(corners.map((corner) => colors[corner]))
  const middles = pieces.map((corners) => {
    const sum = { x: 0, y: 0 }
    for (const corner of corners) {
      sum.x += points[corner].x / corners.length
      sum.y += points[corner].y / corners.length
    }
    return sum
  })
  const last = new Map<string, number>()
  for (const [index, corners] of pieces.entries())
    for (const [at, corner] of corners.entries())
      last.set(edgeKey(corner, corners[(at + 1) % corners.length]), index)
  return pieces.map((corners, index) => {
    const color = colorOf(corners, index)
    const outline = corners.flatMap((corner, at) => {
      const over = last.get(edgeKey(corner, corners[(at + 1) % corners.length])) ?? index
      // One that is seen through would show twice where it reaches under another.
      const covered = over > index && color.a === 1 && colorOf(pieces[over], over).a === 1
      return covered ? [points[corner], middles[over]] : [points[corner]]
    })
    return { outline, color }
  })
}
