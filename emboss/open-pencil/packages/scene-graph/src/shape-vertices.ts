import type { Vector } from './primitives'
import type { ArcData } from './types'

/** Bezier handle length, as a share of the radius, for a quarter circle. */
export const KAPPA = (4 / 3) * (Math.SQRT2 - 1)

const FULL_TURN = 2 * Math.PI

/**
 * Whether a sweep from `start` to `end` is a whole turn: less than 0.001 rad short of one draws the
 * whole ellipse in Figma (desktop, live: 0.00095 short is whole, 0.001 short an arc).
 */
export function sweepsWholeTurn(start: number, end: number): boolean {
  return FULL_TURN - Math.abs(end - start) < 0.001
}

/** Whether an arc sweeps a whole turn, so it is drawn and edited as a whole ellipse or ring. */
export function isWholeArc(arc: Pick<ArcData, 'startingAngle' | 'endingAngle'>): boolean {
  return sweepsWholeTurn(arc.startingAngle, arc.endingAngle)
}

export function polygonVertices(node: {
  width: number
  height: number
  pointCount: number
  type: string
  starInnerRadius: number
}): Vector[] {
  const cx = node.width / 2
  const cy = node.height / 2
  const rx = node.width / 2
  const ry = node.height / 2
  const pointCount = Math.max(3, node.pointCount)
  const isStar = node.type === 'STAR'
  const innerRatio = isStar ? node.starInnerRadius : 1
  const totalPoints = isStar ? pointCount * 2 : pointCount
  const angleOffset = -Math.PI / 2

  return Array.from({ length: totalPoints }, (_, index) => {
    const angle = angleOffset + (2 * Math.PI * index) / totalPoints
    const isInner = isStar && index % 2 === 1
    const radius = isInner ? innerRatio : 1
    return {
      x: cx + rx * radius * Math.cos(angle),
      y: cy + ry * radius * Math.sin(angle)
    }
  })
}
