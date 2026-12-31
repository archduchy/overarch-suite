import type {
  RobloxObjectMark,
  RobloxPlace,
  RobloxUDim2
} from '@open-pencil/scene-graph/plugin-data'
import type { Rect } from '@open-pencil/scene-graph/primitives'

const lengthOf = ([scale, offset]: readonly [number, number], whole: number, unit: number) =>
  scale * whole + offset * unit

const across = (value: RobloxUDim2): [number, number] => [value[0], value[1]]
const down = (value: RobloxUDim2): [number, number] => [value[2], value[3]]

/** What an object's two lengths are shares of. */
function wholes(place: Pick<RobloxPlace, 'shareOf'>, area: Rect): [number, number] {
  if (place.shareOf === 'width') return [area.width, area.width]
  if (place.shareOf === 'height') return [area.height, area.height]
  return [area.width, area.height]
}

function inProportion(
  { ratio, by }: NonNullable<RobloxPlace['aspect']>,
  width: number,
  height: number
): [number, number] {
  if (ratio <= 0) return [width, height]
  const byWidth = by === 'width' || (by === 'fit' && width <= height * ratio)
  return byWidth ? [width, width / ratio] : [height * ratio, height]
}

export type ObjectPlace = Omit<RobloxPlace, 'box' | 'shown' | 'order' | 'zIndex' | 'unsaid'>

/** How large Roblox draws an object in the area its parent gives it. */
export function sizeIn(place: ObjectPlace, area: Rect): [number, number] {
  const [wideOf, tallOf] = wholes(place, area)
  const [least, most] = [place.least ?? [0, 0], place.most ?? [null, null]]
  const limited = (value: number, side: 0 | 1) =>
    Math.min(
      Math.max(value, least[side] * place.unit * place.scale),
      (most[side] ?? Infinity) * place.unit * place.scale
    )
  const width = lengthOf(across(place.size), wideOf, place.unit) * place.scale
  const height = lengthOf(down(place.size), tallOf, place.unit) * place.scale
  const [wide, tall] = place.aspect ? inProportion(place.aspect, width, height) : [width, height]
  return [Math.max(0, limited(wide, 0)), Math.max(0, limited(tall, 1))]
}

/** Where Roblox puts a box of this size by the object's position and anchor. */
export function positionIn(
  place: ObjectPlace,
  area: Rect,
  [width, height]: readonly [number, number]
): Rect {
  return {
    x: area.x + lengthOf(across(place.position), area.width, place.unit) - place.anchor[0] * width,
    y: area.y + lengthOf(down(place.position), area.height, place.unit) - place.anchor[1] * height,
    width,
    height
  }
}

export const placeIn = (place: ObjectPlace, area: Rect): Rect =>
  positionIn(place, area, sizeIn(place, area))

/**
 * A length's `UDim` for a new number of pixels: its share changes where it has one, and its
 * offset where it is pixels alone.
 */
function lengthFor(
  [scale, offset]: readonly [number, number],
  pixels: number,
  whole: number,
  unit: number
): [number, number] {
  return scale !== 0 && whole > 0
    ? [(pixels - offset * unit) / whole, offset]
    : [scale, unit > 0 ? (pixels - scale * whole) / unit : pixels]
}

const joined = ([a, b]: [number, number], [c, d]: [number, number]): RobloxUDim2 => [a, b, c, d]

/** The size that makes an object `width` by `height` in `area`. */
export function sizeFor(
  place: ObjectPlace,
  area: Rect,
  width: number,
  height: number
): RobloxUDim2 {
  const [wideOf, tallOf] = wholes(place, area)
  const own = place.scale || 1
  return joined(
    lengthFor(across(place.size), width / own, wideOf, place.unit),
    lengthFor(down(place.size), height / own, tallOf, place.unit)
  )
}

/** The position that puts an object at `box` in `area`. */
export function positionFor(place: ObjectPlace, area: Rect, box: Rect): RobloxUDim2 {
  const x = box.x - area.x + place.anchor[0] * box.width
  const y = box.y - area.y + place.anchor[1] * box.height
  return joined(
    lengthFor(across(place.position), x, area.width, place.unit),
    lengthFor(down(place.position), y, area.height, place.unit)
  )
}

/** What moves the area an object's children are placed in. */
export type AreaMark = Pick<RobloxObjectMark, 'padding' | 'canvas' | 'scrolled'>

/** The area of a box its padding leaves, or the whole canvas behind a scrolling window. */
export function areaOf(
  width: number,
  height: number,
  unit: number,
  { padding, canvas, scrolled = [0, 0] }: AreaMark
): Rect {
  const wide = canvas ? Math.max(width, lengthOf(across(canvas), width, unit)) : width
  const tall = canvas ? Math.max(height, lengthOf(down(canvas), height, unit)) : height
  const [startX, startY] = [-scrolled[0] * unit, -scrolled[1] * unit]
  if (!padding) return { x: startX, y: startY, width: wide, height: tall }
  const [left, right, top, bottom] = padding
  const x = lengthOf(left, wide, unit)
  const y = lengthOf(top, tall, unit)
  return {
    x: startX + x,
    y: startY + y,
    width: Math.max(0, wide - x - lengthOf(right, wide, unit)),
    height: Math.max(0, tall - y - lengthOf(bottom, tall, unit))
  }
}
