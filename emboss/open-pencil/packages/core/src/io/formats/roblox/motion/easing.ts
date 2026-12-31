import type { Easing } from '@open-pencil/scene-graph'
import { segmentProgress } from '@open-pencil/scene-graph/motion'

/** An easing as `TweenInfo` and `TweenService:GetValue` name it. */
export interface RobloxEasing {
  style:
    | 'Linear'
    | 'Sine'
    | 'Quad'
    | 'Cubic'
    | 'Quart'
    | 'Quint'
    | 'Exponential'
    | 'Circular'
    | 'Back'
  direction: 'In' | 'Out' | 'InOut'
}

const BACK = 1.70158

/** Each style's way in, from 0 to 1. */
const WAYS_IN: Readonly<Record<RobloxEasing['style'], (at: number) => number>> = {
  Linear: (at) => at,
  Sine: (at) => 1 - Math.cos((at * Math.PI) / 2),
  Quad: (at) => at ** 2,
  Cubic: (at) => at ** 3,
  Quart: (at) => at ** 4,
  Quint: (at) => at ** 5,
  Exponential: (at) => (at <= 0 ? 0 : 2 ** (10 * (at - 1))),
  Circular: (at) => 1 - Math.sqrt(1 - at ** 2),
  Back: (at) => at ** 2 * ((BACK + 1) * at - BACK)
}

const STYLES = Object.keys(WAYS_IN) as RobloxEasing['style'][]
const DIRECTIONS: readonly RobloxEasing['direction'][] = ['In', 'Out', 'InOut']

function eased({ style, direction }: RobloxEasing, at: number): number {
  const way = WAYS_IN[style]
  if (direction === 'In') return way(at)
  if (direction === 'Out') return 1 - way(1 - at)
  return at < 0.5 ? way(at * 2) / 2 : 1 - way(2 - at * 2) / 2
}

const CHECKED = 24

/** The easing of Roblox closest to a design's, and how far it strays from it at most, of 1. */
export function nearestEasing(
  easing: Easing,
  duration: number
): { easing: RobloxEasing; off: number } {
  let best: { easing: RobloxEasing; off: number } = {
    easing: { style: 'Linear', direction: 'Out' },
    off: Infinity
  }
  const wanted = Array.from({ length: CHECKED - 1 }, (_, index) => {
    const at = (index + 1) / CHECKED
    return { at, value: segmentProgress(easing, at * duration, duration) }
  })
  for (const style of STYLES)
    for (const direction of DIRECTIONS) {
      const candidate = { style, direction }
      let off = 0
      for (const { at, value } of wanted)
        off = Math.max(off, Math.abs(eased(candidate, at) - value))
      if (off < best.off - 1e-9) best = { easing: candidate, off }
    }
  return best
}

export const easingLuau = ({ style, direction }: RobloxEasing) =>
  `Enum.EasingStyle.${style}, Enum.EasingDirection.${direction}`
