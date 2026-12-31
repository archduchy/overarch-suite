import { converter } from 'culori'

import { BLACK, WHITE } from '../constants'
import type { Color } from '../primitives'
import { fitIntoProfile } from './management'

const toOklab = converter('oklab')

const lab = ({ r, g, b }: Color) => toOklab({ mode: 'rgb', r, g, b })

const shareOf = (percent: number) => Math.min(1, Math.max(0, percent / 100))

/** `percent` of `other` in `color`, as `color-mix(in oklab, …)` mixes them. */
export function mixColors(color: Color, other: Color, percent: number): Color {
  const share = shareOf(percent)
  if (share === 0) return { ...color }
  if (share === 1) return { ...other }
  const alpha = color.a + (other.a - color.a) * share
  const [from, to] = [lab(color), lab(other)]
  // A see-through color counts by how much of it there is.
  const part = alpha === 0 ? share : (other.a * share) / alpha
  const between = (a: number, b: number) => a + (b - a) * part
  return fitIntoProfile(
    {
      mode: 'oklab',
      l: between(from.l, to.l),
      a: between(from.a, to.a),
      b: between(from.b, to.b),
      alpha
    },
    'srgb'
  ).color
}

export const darkened = (color: Color, percent: number) =>
  mixColors(color, { ...BLACK, a: color.a }, percent)

export const lightened = (color: Color, percent: number) =>
  mixColors(color, { ...WHITE, a: color.a }, percent)

/** `percent` more color, or less where it is negative: -100 leaves a gray as light as it. */
export function saturated(color: Color, percent: number): Color {
  const { l, a, b } = lab(color)
  const scale = Math.max(0, 1 + percent / 100)
  if (scale === 1) return { ...color }
  return fitIntoProfile({ mode: 'oklab', l, a: a * scale, b: b * scale, alpha: color.a }, 'srgb')
    .color
}

export const faded = (color: Color, percent: number): Color => ({
  ...color,
  a: color.a * (1 - shareOf(percent))
})
