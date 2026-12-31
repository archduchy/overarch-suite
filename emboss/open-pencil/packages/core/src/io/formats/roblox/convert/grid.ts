import type { SceneNode } from '@open-pencil/scene-graph'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import { int, item, shares, token } from '#core/io/formats/roblox/file/values'
import type { RobloxList, RobloxObject } from '#core/io/formats/roblox/types'

import {
  allInFlow,
  CLOSE,
  contentOf,
  HORIZONTAL,
  paddingItems,
  VERTICAL,
  type FlowChild,
  type Share
} from './list'
import { sameRect } from './place'

export interface RobloxGrid {
  list: RobloxList
  /** What the grid places, in the order it takes it. */
  flow: RobloxObject[]
}

/** Cells this much smaller than their share, so a rounded size never sends one to the next line. */
const SPARE_CELL = 0.9999

const near = (a: number, b: number) => Math.abs(a - b) <= CLOSE

/** The alignment that puts `taken` at `from` in a room of `whole`. */
function alignmentOf(from: number, taken: number, whole: number): Share | null {
  const shares = [0, 0.5, 1] as const
  return shares.find((share) => near(from, (whole - taken) * share)) ?? null
}

/** The boxes in reading order, row by row or column by column. */
const inOrder = (objects: readonly RobloxObject[], byRows: boolean) =>
  objects.toSorted(({ box: a }, { box: b }) => {
    const [line, along] = byRows ? [a.y - b.y, a.x - b.x] : [a.x - b.x, a.y - b.y]
    return Math.abs(line) > CLOSE ? line : along
  })

/**
 * A grid, or the wrapped lines of an auto layout, as a Roblox grid, when Roblox would then put
 * every child where the design has it: boxes of one size, no cell left empty between them.
 */
export function nativeGrid(
  node: SceneNode,
  box: Rect,
  children: readonly FlowChild[],
  objects: number
): RobloxGrid | null {
  const wraps = node.layoutWrap === 'WRAP'
  const byRows = node.layoutMode === 'GRID' || (wraps && node.layoutMode === 'HORIZONTAL')
  const laidOut = byRows || (wraps && node.layoutMode === 'VERTICAL')
  const content = laidOut && allInFlow(children, objects) ? contentOf(node, box) : null
  if (!content) return null

  const flow = inOrder(
    children.map(({ object }) => object),
    byRows
  )
  const [first] = flow
  const { x, y, width, height } = first.box
  const line = flow.filter(({ box: each }) => (byRows ? near(each.y, y) : near(each.x, x))).length
  const nextAcross = flow.find(({ box: each }) => each.x > x + CLOSE)
  const nextDown = flow.find(({ box: each }) => each.y > y + CLOSE)
  const stepX = nextAcross ? nextAcross.box.x - x : width
  const stepY = nextDown ? nextDown.box.y - y : height
  if (stepX < width - CLOSE || stepY < height - CLOSE) return null
  const kept = flow.every((object, index) => {
    const [along, across] = [index % line, Math.floor(index / line)]
    const [column, row] = byRows ? [along, across] : [across, along]
    const cell = { x: x + column * stepX, y: y + row * stepY, width, height }
    return object.rotation === 0 && sameRect(object.box, cell, CLOSE)
  })
  const lines = Math.ceil(flow.length / line)
  const [columns, rows] = byRows ? [line, lines] : [lines, line]
  const horizontal = alignmentOf(x - content.x, (columns - 1) * stepX + width, content.width)
  const vertical = alignmentOf(y - content.y, (rows - 1) * stepY + height, content.height)
  if (!kept || horizontal === null || vertical === null) return null

  const cell = { x: width * SPARE_CELL, y: height * SPARE_CELL }
  const { Horizontal, Vertical } = ROBLOX_ENUMS.FillDirection
  const grid = item('UIGridLayout', {
    CellPadding: shares((stepX - cell.x) / content.width, (stepY - cell.y) / content.height),
    CellSize: shares(cell.x / content.width, cell.y / content.height),
    FillDirection: token(byRows ? Horizontal : Vertical),
    FillDirectionMaxCells: int(line),
    HorizontalAlignment: token(HORIZONTAL[horizontal]),
    SortOrder: token(ROBLOX_ENUMS.SortOrder.LayoutOrder),
    VerticalAlignment: token(VERTICAL[vertical])
  })
  return { list: { items: [grid, ...paddingItems(node, box)], content }, flow }
}
