import { sumBy } from 'es-toolkit'

import type { Rect } from '@open-pencil/scene-graph/primitives'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import type { UDim } from '#core/io/formats/roblox/file/values'

import { childOf, numberOf, valueOf, type ReadObject } from './objects'

/** An object a layout places, with the size it asks for. */
export interface Arranged {
  object: ReadObject
  width: number
  height: number
}

const pixels = ({ scale, offset }: UDim, whole: number, unit: number) =>
  scale * whole + offset * unit
const NOTHING: UDim = { scale: 0, offset: 0 }

/** How far along the room that is left things stand, by an alignment's number. */
function alongX(layout: ReadObject): number {
  const { Center, Right } = ROBLOX_ENUMS.HorizontalAlignment
  const value = valueOf(layout, 'HorizontalAlignment', 'token')
  if (value === Center) return 0.5
  return value === Right ? 1 : 0
}

function alongY(layout: ReadObject): number {
  const { Center, Bottom } = ROBLOX_ENUMS.VerticalAlignment
  const value = valueOf(layout, 'VerticalAlignment', 'token')
  if (value === Center) return 0.5
  return value === Bottom ? 1 : 0
}

/** The objects in the order a layout takes them, by their number or by their name. */
export function sorted<T extends { object: ReadObject }>(
  layout: ReadObject,
  items: readonly T[]
): T[] {
  // A layout saved without the property sorts by the number.
  const byName = valueOf(layout, 'SortOrder', 'token') === ROBLOX_ENUMS.SortOrder.Name
  return byName
    ? items.toSorted((a, b) => a.object.name.localeCompare(b.object.name, 'en'))
    : items.toSorted(
        (a, b) =>
          (numberOf(a.object, 'LayoutOrder') ?? 0) - (numberOf(b.object, 'LayoutOrder') ?? 0)
      )
}

interface Flowed {
  item: Arranged
  along: number
  across: number
}

/** The room between things, and before the first, that a flex alignment makes of what is left. */
function spread(flex: number | undefined, left: number, count: number): [number, number] | null {
  const { SpaceAround, SpaceBetween, SpaceEvenly } = ROBLOX_ENUMS.UIFlexAlignment
  if (left <= 0) return null
  if (flex === SpaceBetween) return count > 1 ? [left / (count - 1), 0] : null
  if (flex === SpaceAround) return [left / count, left / count / 2]
  return flex === SpaceEvenly ? [left / (count + 1), left / (count + 1)] : null
}

function growthOf({ object }: Arranged, fills: boolean): number {
  const flex = childOf(object, 'UIFlexItem')
  const mode = flex && valueOf(flex, 'FlexMode', 'token')
  const { Grow, Fill, Custom, None } = ROBLOX_ENUMS.UIFlexMode
  if (mode === Grow || mode === Fill) return 1
  if (mode === Custom && flex) return numberOf(flex, 'GrowRatio') ?? 0
  return fills && mode !== None ? 1 : 0
}

/** Where a `UIListLayout` puts what it holds, in the order it takes it. */
export function arrangeList(
  layout: ReadObject,
  items: readonly Arranged[],
  area: Rect,
  unit: number
): Map<ReadObject, Rect> {
  const row = valueOf(layout, 'FillDirection', 'token') === ROBLOX_ENUMS.FillDirection.Horizontal
  const [long, wide] = row ? [area.width, area.height] : [area.height, area.width]
  const gap = pixels(valueOf(layout, 'Padding', 'UDim') ?? NOTHING, long, unit)
  const wraps = valueOf(layout, 'Wraps', 'bool') === true
  const flex = valueOf(layout, row ? 'HorizontalFlex' : 'VerticalFlex', 'token')
  const [startAlong, startAcross] = row
    ? [alongX(layout), alongY(layout)]
    : [alongY(layout), alongX(layout)]

  const lines: Flowed[][] = [[]]
  let used = 0
  for (const item of sorted(layout, items)) {
    const [along, across] = row ? [item.width, item.height] : [item.height, item.width]
    if (wraps && lines[lines.length - 1].length > 0 && used + along > long + 0.01) {
      lines.push([])
      used = 0
    }
    lines[lines.length - 1].push({ item, along, across })
    used += along + gap
  }

  const heights = lines.map((line) => line.reduce((most, { across }) => Math.max(most, across), 0))
  const tall = sumBy(heights, (height) => height) + gap * (lines.length - 1)
  let across = (wide - tall) * startAcross
  const places = new Map<ReadObject, Rect>()
  for (const [index, line] of lines.entries()) {
    const taken = sumBy(line, (each) => each.along) + gap * Math.max(0, line.length - 1)
    const left = long - taken
    const fills = flex === ROBLOX_ENUMS.UIFlexAlignment.Fill
    const growths = line.map(({ item }) => growthOf(item, fills))
    const growth = sumBy(growths, (each) => each)
    const spaced = growth > 0 ? null : spread(flex, left, line.length)
    const grown = growth > 0 && left > 0 ? left / growth : 0
    let along = spaced ? spaced[1] : (long - taken - grown * growth) * startAlong
    for (const [at, each] of line.entries()) {
      const length = each.along + grown * growths[at]
      const offset = across + (heights[index] - each.across) * startAcross
      places.set(
        each.item.object,
        row
          ? { x: area.x + along, y: area.y + offset, width: length, height: each.across }
          : { x: area.x + offset, y: area.y + along, width: each.across, height: length }
      )
      along += length + gap + (spaced?.[0] ?? 0)
    }
    across += heights[index] + gap
  }
  return places
}

/** Where a `UIGridLayout` puts what it holds, each in a cell of one size. */
export function arrangeGrid(
  layout: ReadObject,
  items: readonly Arranged[],
  area: Rect,
  unit: number
): Map<ReadObject, Rect> {
  const cell = valueOf(layout, 'CellSize', 'UDim2') ?? {
    x: { scale: 0, offset: 100 },
    y: { scale: 0, offset: 100 }
  }
  const padding = valueOf(layout, 'CellPadding', 'UDim2') ?? {
    x: { scale: 0, offset: 5 },
    y: { scale: 0, offset: 5 }
  }
  const width = Math.max(1, pixels(cell.x, area.width, unit))
  const height = Math.max(1, pixels(cell.y, area.height, unit))
  const [gapX, gapY] = [pixels(padding.x, area.width, unit), pixels(padding.y, area.height, unit)]
  const byRows = valueOf(layout, 'FillDirection', 'token') !== ROBLOX_ENUMS.FillDirection.Vertical
  const most = numberOf(layout, 'FillDirectionMaxCells') ?? 0
  const [room, step] = byRows
    ? [area.width + gapX, width + gapX]
    : [area.height + gapY, height + gapY]
  const fitting = Math.max(1, step > 0 ? Math.floor(room / step + 1e-6) : items.length)
  const line = most > 0 ? Math.min(most, fitting) : fitting
  const longest = Math.min(line, items.length)
  const lines = Math.ceil(items.length / line)
  const [columns, rows] = byRows ? [longest, lines] : [lines, longest]
  const left = area.x + (area.width - columns * (width + gapX) + gapX) * alongX(layout)
  const top = area.y + (area.height - rows * (height + gapY) + gapY) * alongY(layout)
  const corner = valueOf(layout, 'StartCorner', 'token') ?? 0
  const [fromRight, fromBottom] = [corner % 2 === 1, corner >= 2]
  const places = new Map<ReadObject, Rect>()
  sorted(layout, items).forEach(({ object }, index) => {
    const [first, second] = [index % line, Math.floor(index / line)]
    const [column, row] = byRows ? [first, second] : [second, first]
    places.set(object, {
      x: left + (fromRight ? columns - 1 - column : column) * (width + gapX),
      y: top + (fromBottom ? rows - 1 - row : row) * (height + gapY),
      width,
      height
    })
  })
  return places
}
