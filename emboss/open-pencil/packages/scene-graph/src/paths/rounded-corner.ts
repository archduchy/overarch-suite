import type { Vector } from '../primitives'

/** Cubic handle length, as a fraction of the radius, of a circular arc turning by `angle`. */
function arcHandle(angle: number): number {
  return (4 / 3) * Math.tan(angle / 4)
}

export interface RoundedCorner {
  /** Where the arc leaves the incoming segment and joins the outgoing one. */
  start: Vector
  end: Vector
  handleIn: Vector
  handleOut: Vector
}

/**
 * The arc rounding `corner` between straight runs from `from` and to `after`, or null when the
 * runs do not turn or have no length. A radius never takes more than half of either run.
 */
export function roundedCorner(
  from: Vector,
  corner: Vector,
  after: Vector,
  radius: number
): RoundedCorner | null {
  const inLength = Math.hypot(corner.x - from.x, corner.y - from.y)
  const outLength = Math.hypot(after.x - corner.x, after.y - corner.y)
  if (radius <= 0 || inLength === 0 || outLength === 0) return null
  const inDir = { x: (corner.x - from.x) / inLength, y: (corner.y - from.y) / inLength }
  const outDir = { x: (after.x - corner.x) / outLength, y: (after.y - corner.y) / outLength }
  const turn = Math.acos(Math.max(-1, Math.min(1, inDir.x * outDir.x + inDir.y * outDir.y)))
  if (turn <= 1e-6) return null
  const reach = Math.min(radius * Math.tan(turn / 2), inLength / 2, outLength / 2)
  const handle = arcHandle(turn) * (reach / Math.tan(turn / 2))
  const start = { x: corner.x - inDir.x * reach, y: corner.y - inDir.y * reach }
  const end = { x: corner.x + outDir.x * reach, y: corner.y + outDir.y * reach }
  return {
    start,
    end,
    handleIn: { x: start.x + inDir.x * handle, y: start.y + inDir.y * handle },
    handleOut: { x: end.x - outDir.x * handle, y: end.y - outDir.y * handle }
  }
}
