import type { Brush, PenPoint } from '#pixels/stroke/brush'

/** A brush without a colour, for tools that take their colours from pictures. */
export type Tip = Omit<Brush, 'color' | 'erase'>

const MOST_SIZE = 5000
/** Further out than this no pen can be; a line from there would never end. */
const FAR = 200_000

function check(name: string, value: number | undefined, min: number, max: number): void {
  if (value === undefined || (value >= min && value <= max)) return
  throw new RangeError(`"${name}" must be a number from ${min} to ${max}`)
}

/** Refuses a brush that makes no sense, before a stroke starts. */
export function checkTip(tip: Tip): void {
  check('size', tip.size, 0.1, MOST_SIZE)
  check('hardness', tip.hardness, 0, 1)
  check('flow', tip.flow, 0, 1)
  check('opacity', tip.opacity, 0, 1)
  check('spacing', tip.spacing, 0.001, 10)
  check('angle', tip.angle, -3600, 3600)
  check('roundness', tip.roundness, 0.01, 1)
  check('string', tip.string, 0, MOST_SIZE)
  check('average', tip.average, 0, 1000)
}

export function checkPoint({ x, y, pressure = 1 }: PenPoint): void {
  if (Math.abs(x) <= FAR && Math.abs(y) <= FAR && pressure >= 0 && pressure <= 1) return
  throw new RangeError('A pen point must be a place near the picture, with a pressure of 0 to 1')
}
