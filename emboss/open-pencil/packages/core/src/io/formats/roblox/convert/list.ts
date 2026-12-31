import type { SceneNode } from '@open-pencil/scene-graph'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import { item, share, token, type RobloxItem } from '#core/io/formats/roblox/file/values'
import type { RobloxList, RobloxObject } from '#core/io/formats/roblox/types'

import { sameRect } from './place'

/** A layer an auto layout places, with the object it became. */
export interface FlowChild {
  node: SceneNode
  object: RobloxObject
}

/** How far a list may put a child from where the design has it, in the design's pixels. */
export const CLOSE = 0.5

const START = 0
const MIDDLE = 0.5
const END = 1

const ALONG = { MIN: START, CENTER: MIDDLE, MAX: END, SPACE_BETWEEN: START } as const
export const HORIZONTAL = {
  [START]: ROBLOX_ENUMS.HorizontalAlignment.Left,
  [MIDDLE]: ROBLOX_ENUMS.HorizontalAlignment.Center,
  [END]: ROBLOX_ENUMS.HorizontalAlignment.Right
} as const
export const VERTICAL = {
  [START]: ROBLOX_ENUMS.VerticalAlignment.Top,
  [MIDDLE]: ROBLOX_ENUMS.VerticalAlignment.Center,
  [END]: ROBLOX_ENUMS.VerticalAlignment.Bottom
} as const

export type Share = typeof START | typeof MIDDLE | typeof END

function acrossShare(node: SceneNode): Share | null {
  if (node.counterAxisAlign === 'CENTER') return MIDDLE
  if (node.counterAxisAlign === 'MAX') return END
  return node.counterAxisAlign === 'MIN' || node.counterAxisAlign === 'STRETCH' ? START : null
}

/** Where Roblox's list puts children of these sizes, along and across, in the content box. */
export function placeInList(
  children: readonly { along: number; across: number }[],
  content: { along: number; across: number },
  list: { gap: number; spread: boolean; along: number; across: number }
): { along: number; across: number }[] {
  const total = children.reduce((sum, child) => sum + child.along, 0)
  const gaps = Math.max(1, children.length - 1)
  const gap = list.spread ? Math.max(0, content.along - total) / gaps : list.gap
  let at = list.spread ? 0 : (content.along - total - gap * gaps) * list.along
  return children.map((child) => {
    const place = { along: at, across: (content.across - child.across) * list.across }
    at += child.along + gap
    return place
  })
}

interface ListLook {
  row: boolean
  spread: boolean
  along: Share
  across: Share
}

/** The Studio objects that make a frame lay its children out as `node` does. */
function listItems(
  node: SceneNode,
  box: Rect,
  content: Rect,
  { row, spread, along, across }: ListLook
): RobloxItem[] {
  const alignment = row
    ? { HorizontalAlignment: HORIZONTAL[along], VerticalAlignment: VERTICAL[across] }
    : { HorizontalAlignment: HORIZONTAL[across], VerticalAlignment: VERTICAL[along] }
  const spreading = token(ROBLOX_ENUMS.UIFlexAlignment.SpaceBetween)
  return [
    item('UIListLayout', {
      FillDirection: token(ROBLOX_ENUMS.FillDirection[row ? 'Horizontal' : 'Vertical']),
      HorizontalAlignment: token(alignment.HorizontalAlignment),
      VerticalAlignment: token(alignment.VerticalAlignment),
      Padding: share(spread ? 0 : node.itemSpacing / (row ? content.width : content.height)),
      SortOrder: token(ROBLOX_ENUMS.SortOrder.LayoutOrder),
      ...(spread && (row ? { HorizontalFlex: spreading } : { VerticalFlex: spreading }))
    }),
    ...paddingItems(node, box)
  ]
}

/** An auto layout's padding, as shares of its box. */
export function paddingItems(node: SceneNode, box: Rect): RobloxItem[] {
  if (node.paddingLeft || node.paddingRight || node.paddingTop || node.paddingBottom) {
    return [
      item('UIPadding', {
        PaddingBottom: share(node.paddingBottom / box.height),
        PaddingLeft: share(node.paddingLeft / box.width),
        PaddingRight: share(node.paddingRight / box.width),
        PaddingTop: share(node.paddingTop / box.height)
      })
    ]
  }
  return []
}

/** What an auto layout's padding leaves of `box`, or null for nothing. */
export function contentOf(node: SceneNode, box: Rect): Rect | null {
  const content = {
    x: box.x + node.paddingLeft,
    y: box.y + node.paddingTop,
    width: box.width - node.paddingLeft - node.paddingRight,
    height: box.height - node.paddingTop - node.paddingBottom
  }
  return content.width > 0 && content.height > 0 ? content : null
}

/** Whether all a layer holds takes a turn in its layout, each layer as one object. */
export const allInFlow = (children: readonly FlowChild[], objects: number) =>
  children.length > 1 &&
  // Roblox lists everything a list holds, a layer placed by hand or an extra picture as well.
  children.length === objects &&
  children.every(({ node }) => node.layoutPositioning !== 'ABSOLUTE')

/** Lets the layers that fill keep filling, where that changes nothing now: the list is full. */
function growChildren(children: readonly FlowChild[]): void {
  for (const { node, object } of children)
    if (node.layoutGrow > 0)
      object.modifiers.push(item('UIFlexItem', { FlexMode: token(ROBLOX_ENUMS.UIFlexMode.Fill) }))
}

/**
 * An auto layout as a Roblox list, when Roblox would then put every child where the design has
 * it: one row or column of upright boxes, each a single object as large as its layer.
 */
export function nativeList(
  node: SceneNode,
  box: Rect,
  children: readonly FlowChild[],
  objects: number
): RobloxList | null {
  const row = node.layoutMode === 'HORIZONTAL'
  if (!row && node.layoutMode !== 'VERTICAL') return null
  const across = acrossShare(node)
  const fits =
    node.layoutWrap === 'NO_WRAP' &&
    node.itemSpacing >= 0 &&
    across !== null &&
    allInFlow(children, objects)
  const content = fits ? contentOf(node, box) : null
  if (!content || across === null) return null
  const spread = node.primaryAxisAlign === 'SPACE_BETWEEN'
  const along: Share = ALONG[node.primaryAxisAlign]
  const flow = children.map(({ object }) => object)
  const sizes = flow.map(({ box: { width, height } }) =>
    row ? { along: width, across: height } : { along: height, across: width }
  )
  const places = placeInList(
    sizes,
    row
      ? { along: content.width, across: content.height }
      : { along: content.height, across: content.width },
    { gap: node.itemSpacing, spread, along, across }
  )
  const kept = flow.every((object, index) => {
    const place = places[index]
    const { width, height } = object.box
    const x = content.x + (row ? place.along : place.across)
    const y = content.y + (row ? place.across : place.along)
    return object.rotation === 0 && sameRect(object.box, { x, y, width, height }, CLOSE)
  })
  if (!kept) return null

  const total = sizes.reduce((sum, size) => sum + size.along, 0)
  const room = (row ? content.width : content.height) - node.itemSpacing * (sizes.length - 1)
  if (!spread && Math.abs(room - total) <= CLOSE) growChildren(children)
  return { items: listItems(node, box, content, { row, spread, along, across }), content }
}
