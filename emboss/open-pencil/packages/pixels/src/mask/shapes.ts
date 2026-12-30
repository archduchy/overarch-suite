import type { PixelRect } from '../tiles'
import { Mask } from './mask'

/** A place in a picture, in pixels; the middle of the first pixel is 0.5, 0.5. */
export interface PixelPoint {
  x: number
  y: number
}

/** Rows a soft edge is measured on inside one pixel. Along a row the cover is exact. */
const SUB_ROWS = 16

/**
 * Collects how much of each pixel of a row a shape covers. Whole runs cost two writes, so wide
 * shapes are as cheap as narrow ones.
 */
class RowCover {
  private readonly part: Float64Array
  private readonly run: Float64Array

  constructor(
    private readonly left: number,
    private readonly length: number,
    private readonly soft: boolean
  ) {
    this.part = new Float64Array(length + 1)
    this.run = new Float64Array(length + 2)
  }

  /** Adds the stretch from `from` to `to`, in picture coordinates. */
  add(from: number, to: number): void {
    let a = Math.min(Math.max(from - this.left, 0), this.length)
    let b = Math.min(Math.max(to - this.left, 0), this.length)
    if (!this.soft) {
      a = Math.ceil(a - 0.5)
      b = Math.ceil(b - 0.5)
    }
    if (b <= a) return
    const first = Math.floor(a)
    const last = Math.floor(b)
    if (first === last) {
      this.part[first] += b - a
      return
    }
    this.part[first] += first + 1 - a
    this.part[last] += b - last
    this.run[first + 1] += 1
    this.run[last] -= 1
  }

  /** Writes the row as 0 to 255 and starts over. */
  finish(row: Uint8Array, subRows: number): void {
    let whole = 0
    const scale = 255 / subRows
    for (let x = 0; x < this.length; x++) {
      whole += this.run[x]
      row[x] = Math.min(255, Math.round((whole + this.part[x]) * scale))
    }
    this.part.fill(0)
    this.run.fill(0)
  }
}

interface Edge {
  top: number
  bottom: number
  /** Where the edge crosses y = 0, and how far x moves per pixel down. */
  at: number
  slope: number
}

function edgesOf(points: readonly PixelPoint[]): Edge[] {
  const edges: Edge[] = []
  let from = points[points.length - 1]
  for (const to of points) {
    if (from.y !== to.y) {
      const slope = (to.x - from.x) / (to.y - from.y)
      edges.push({
        top: Math.min(from.y, to.y),
        bottom: Math.max(from.y, to.y),
        at: from.x - from.y * slope,
        slope
      })
    }
    from = to
  }
  return edges.sort((a, b) => a.top - b.top)
}

function boundsOf(points: readonly PixelPoint[]): PixelRect {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const p of points) {
    box.x0 = Math.min(box.x0, p.x)
    box.y0 = Math.min(box.y0, p.y)
    box.x1 = Math.max(box.x1, p.x)
    box.y1 = Math.max(box.y1, p.y)
  }
  return box
}

/**
 * A closed outline from its corners, for the polygon tool and the lasso. Where the outline
 * crosses itself, parts enclosed twice are outside (even-odd).
 */
export function polygonMask(
  width: number,
  height: number,
  points: readonly PixelPoint[],
  soft = true
): Mask {
  if (points.length < 3) return new Mask(width, height)
  const box = boundsOf(points)
  const left = Math.max(0, Math.floor(box.x0))
  const right = Math.min(width, Math.ceil(box.x1))
  if (left >= right) return new Mask(width, height)
  const cover = new RowCover(left, right - left, soft)
  const waiting = edgesOf(points)
  const rows = soft ? SUB_ROWS : 1
  let next = 0
  let active: Edge[] = []
  return Mask.fromRows(width, height, box, (y, row) => {
    while (next < waiting.length && waiting[next].top <= y + 1) active.push(waiting[next++])
    active = active.filter((edge) => edge.bottom > y)
    for (let s = 0; s < rows; s++) {
      const at = y + (s + 0.5) / rows
      const cuts: number[] = []
      for (const edge of active) {
        if (edge.top <= at && edge.bottom > at) cuts.push(edge.at + edge.slope * at)
      }
      cuts.sort((a, b) => a - b)
      for (let i = 0; i + 1 < cuts.length; i += 2) cover.add(cuts[i], cuts[i + 1])
    }
    cover.finish(row, rows)
  })
}

/** A box on whole pixels. */
export function rectangleMask(width: number, height: number, box: PixelRect): Mask {
  const whole = {
    x0: Math.round(box.x0),
    y0: Math.round(box.y0),
    x1: Math.round(box.x1),
    y1: Math.round(box.y1)
  }
  return Mask.fromRows(width, height, whole, (_y, row) => {
    row.fill(255)
  })
}

/** The ellipse that touches all four sides of a box. */
export function ellipseMask(width: number, height: number, box: PixelRect, soft = true): Mask {
  const cx = (box.x0 + box.x1) / 2
  const cy = (box.y0 + box.y1) / 2
  const rx = (box.x1 - box.x0) / 2
  const ry = (box.y1 - box.y0) / 2
  const left = Math.max(0, Math.floor(box.x0))
  const right = Math.min(width, Math.ceil(box.x1))
  if (rx <= 0 || ry <= 0 || left >= right) return new Mask(width, height)
  const cover = new RowCover(left, right - left, soft)
  const rows = soft ? SUB_ROWS : 1
  return Mask.fromRows(width, height, box, (y, row) => {
    for (let s = 0; s < rows; s++) {
      const v = (y + (s + 0.5) / rows - cy) / ry
      if (v <= -1 || v >= 1) continue
      const half = rx * Math.sqrt(1 - v * v)
      cover.add(cx - half, cx + half)
    }
    cover.finish(row, rows)
  })
}
