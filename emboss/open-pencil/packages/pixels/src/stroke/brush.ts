import type { Paint } from '../blend/paint'

/** A pen or mouse point in picture pixels; pressure 0 to 1. */
export interface PenPoint {
  x: number
  y: number
  pressure?: number
}

export interface Brush extends Paint {
  /** Diameter in pixels. */
  size: number
  /** 0 is soft from the middle on, 1 has a sharp edge. */
  hardness: number
  /** How much each dab adds, 0 to 1; dabs pile up until the stroke's opacity. */
  flow: number
  /** Distance between dabs, as a share of the size. */
  spacing: number
  /** Hard pixels: no soft edge, and a 1 px brush draws exact 1 px lines. */
  pencil?: boolean
  /** Turn of the tip in degrees, clockwise. */
  angle?: number
  /** Height of the tip as a share of its width, above 0 up to 1. */
  roundness?: number
  pressureSize?: boolean
  pressureOpacity?: boolean
  pressureFlow?: boolean
  /** Smoothing by a pulled string: the brush follows once the pen is this many pixels away. */
  string?: number
  /** Smoothing by a moving average over this many points. */
  average?: number
}

/** Numbers per dab in a dab list: middle x and y, radius, flow, and the most it may cover. */
export const DAB_FIELDS = 5

const MIN_STEP = 0.5

/** Turns pen points into dabs. The same points always give the same dabs. */
export class DabPath {
  private dabs: number[] = []
  private last: Required<PenPoint> | null = null
  /** Way to go until the next dab. */
  private left = 0
  private pulled: Required<PenPoint> | null = null
  private recent: Required<PenPoint>[] = []

  constructor(private readonly brush: Brush) {}

  add(point: PenPoint): void {
    let next = { x: point.x, y: point.y, pressure: point.pressure ?? 1 }
    const string = this.brush.string ?? 0
    if (string > 0) {
      const from = this.pulled
      if (from) {
        const dx = next.x - from.x
        const dy = next.y - from.y
        const far = Math.hypot(dx, dy)
        if (far <= string) return
        const k = (far - string) / far
        next = { x: from.x + dx * k, y: from.y + dy * k, pressure: next.pressure }
      }
      this.pulled = next
    }
    const average = Math.round(this.brush.average ?? 0)
    if (average > 1) {
      this.recent.push(next)
      if (this.recent.length > average) this.recent.shift()
      next = this.middle()
    }
    this.lineTo(next)
  }

  /** A straight line without smoothing. */
  line(from: PenPoint, to: PenPoint): void {
    this.lineTo({ x: from.x, y: from.y, pressure: from.pressure ?? 1 })
    this.lineTo({ x: to.x, y: to.y, pressure: to.pressure ?? 1 })
  }

  /** Lets the averaged line catch up with the pen. */
  finish(): void {
    while (this.recent.length > 1) {
      this.recent.shift()
      this.lineTo(this.middle())
    }
    this.recent = []
    if (this.brush.pencil && this.last && this.left < this.pencilStep()) this.pencilDab(this.last)
  }

  /** The dabs made since the last call, `DAB_FIELDS` numbers each. */
  take(): Float64Array<ArrayBuffer> {
    const out = Float64Array.from(this.dabs)
    this.dabs = []
    return out
  }

  private middle(): Required<PenPoint> {
    const sum = { x: 0, y: 0, pressure: 0 }
    for (const p of this.recent) {
      sum.x += p.x
      sum.y += p.y
      sum.pressure += p.pressure
    }
    const n = this.recent.length
    return { x: sum.x / n, y: sum.y / n, pressure: sum.pressure / n }
  }

  private lineTo(to: Required<PenPoint>): void {
    if (this.brush.pencil) {
      this.pencilTo(to)
      return
    }
    const from = this.last
    this.last = to
    if (!from) {
      this.dab(to.x, to.y, to.pressure)
      this.left = this.step(to.pressure)
      return
    }
    const dx = to.x - from.x
    const dy = to.y - from.y
    const far = Math.hypot(dx, dy)
    if (far === 0) return
    let at = this.left
    while (at <= far) {
      const k = at / far
      const pressure = from.pressure + (to.pressure - from.pressure) * k
      this.dab(from.x + dx * k, from.y + dy * k, pressure)
      at += this.step(pressure)
    }
    this.left = at - far
  }

  private step(pressure: number): number {
    const size = this.brush.size * (this.brush.pressureSize ? pressure : 1)
    return Math.max(MIN_STEP, size * this.brush.spacing)
  }

  private dab(x: number, y: number, pressure: number): void {
    const { size, flow, pressureSize, pressureFlow, pressureOpacity } = this.brush
    this.dabs.push(
      x,
      y,
      Math.max(0.5, (size / 2) * (pressureSize ? pressure : 1)),
      flow * (pressureFlow ? pressure : 1),
      pressureOpacity ? pressure : 1
    )
  }

  /** Close enough that the edge of a big round tip stays round to a sixth of a pixel. */
  private pencilStep(): number {
    return Math.max(1, Math.floor(this.brush.size / 64))
  }

  /** Walks whole pixels, corner to corner, so a line never has gaps or double pixels. */
  private pencilTo(to: Required<PenPoint>): void {
    const shift = Math.round(this.brush.size) % 2 === 0 ? 0.5 : 0
    const end = {
      x: Math.floor(to.x + shift),
      y: Math.floor(to.y + shift),
      pressure: to.pressure
    }
    const from = this.last
    this.last = end
    if (!from) {
      this.pencilDab(end)
      this.left = this.pencilStep()
      return
    }
    const wide = Math.abs(end.x - from.x)
    const high = Math.abs(end.y - from.y)
    const stepX = Math.sign(end.x - from.x)
    const stepY = Math.sign(end.y - from.y)
    const steps = Math.max(wide, high)
    let { x, y } = from
    let rest = wide - high
    for (let i = 1; i <= steps; i++) {
      const twice = rest * 2
      if (twice > -high) {
        rest -= high
        x += stepX
      }
      if (twice < wide) {
        rest += wide
        y += stepY
      }
      if (--this.left > 0) continue
      this.pencilDab({
        x,
        y,
        pressure: from.pressure + ((end.pressure - from.pressure) * i) / steps
      })
      this.left = this.pencilStep()
    }
  }

  private pencilDab(cell: Required<PenPoint>): void {
    const { size, flow, pressureSize, pressureFlow, pressureOpacity } = this.brush
    const whole = Math.max(1, Math.round(size * (pressureSize ? cell.pressure : 1)))
    const middle = whole % 2 === 0 ? 0 : 0.5
    this.dabs.push(
      cell.x + middle,
      cell.y + middle,
      whole / 2,
      flow * (pressureFlow ? cell.pressure : 1),
      pressureOpacity ? cell.pressure : 1
    )
  }
}
