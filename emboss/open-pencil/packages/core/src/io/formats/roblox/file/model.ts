import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

import type { RobloxExportOptions, RobloxObject } from '#core/io/formats/roblox/types'

import { ROBLOX_ENUMS } from './enums'
import {
  bool,
  float,
  int,
  item,
  shares,
  text,
  token,
  vector,
  type RobloxItem,
  type RobloxProperties
} from './values'
import { writableText } from './xml'

const LONGEST_NAME = 100

/** The attribute that says which picture an image waits for, until it has an id. */
export const PICTURE_ATTRIBUTE = 'Picture'

/** An asset's address in Roblox. */
export const assetAddress = (id: string) => `rbxassetid://${id}`

/** `name` as Studio shows it on one line. */
export function plainName(name: string, fallback: string): string {
  const clean = writableText(name).replace(/\s+/g, ' ').trim()
  return Array.from(clean).slice(0, LONGEST_NAME).join('').trimEnd() || fallback
}

/**
 * Names every object so that a script can tell it from those beside it: a second `Button` in one
 * holder becomes `Button 2`.
 */
export function nameObjects(objects: readonly RobloxObject[]): void {
  const taken = new Set<string>()
  for (const object of objects) {
    const name = plainName(object.name, object.className)
    let unique = name
    for (let number = 2; taken.has(unique); number++) unique = `${name} ${number}`
    taken.add(unique)
    object.name = unique
    nameObjects(object.children)
  }
}

/** Where a box lies in another, as shares of it, by the point `anchor` of the box. */
export function placeIn(
  box: Rect,
  holder: Rect,
  anchor: Vector
): { position: Vector; size: Vector } {
  return {
    position: {
      x: (box.x + box.width * anchor.x - holder.x) / holder.width,
      y: (box.y + box.height * anchor.y - holder.y) / holder.height
    },
    size: { x: box.width / holder.width, y: box.height / holder.height }
  }
}

function objectItem(
  object: RobloxObject,
  holder: Rect,
  layer: number,
  pictureIds: ReadonlyMap<string, string> | undefined
): RobloxItem {
  const { position, size } = placeIn(object.box, holder, object.anchor)
  const properties: RobloxProperties = {
    Name: text(object.name),
    AnchorPoint: vector(object.anchor.x, object.anchor.y),
    Position: shares(position.x, position.y),
    Size: shares(size.x, size.y),
    ZIndex: int(layer),
    LayoutOrder: int(object.order),
    BorderSizePixel: int(0),
    ...(object.rotation !== 0 && { Rotation: float(object.rotation) }),
    ...object.properties
  }
  const { picture } = object
  if (picture) {
    const id = pictureIds?.get(picture.name)
    properties.ImageContent = { type: 'Content', value: id ? assetAddress(id) : null }
  }
  return {
    className: object.className,
    properties,
    ...(picture && { attributes: { [PICTURE_ATTRIBUTE]: picture.name } }),
    children: [...objectModifiers(object), ...childItems(object, pictureIds)]
  }
}

const objectModifiers = (object: RobloxObject) => [
  ...(object.list?.items ?? []),
  ...object.modifiers
]

function childItems(
  object: RobloxObject,
  pictureIds: ReadonlyMap<string, string> | undefined
): RobloxItem[] {
  const holder = object.list?.content ?? object.box
  return object.children.map((child, index) => objectItem(child, holder, index + 1, pictureIds))
}

/**
 * The exported screen as a `ScreenGui`. Everything in it is a share of the frame it is in, and the
 * outermost keeps the design's proportions, so it looks the same on every screen size.
 */
export function screenItem(
  screen: RobloxObject,
  { pictureIds }: Pick<RobloxExportOptions, 'pictureIds'>
): RobloxItem {
  const frame = objectItem({ ...screen, anchor: { x: 0.5, y: 0.5 } }, screen.box, 1, pictureIds)
  frame.properties.Name = text('Screen')
  frame.properties.Position = shares(0.5, 0.5)
  frame.children.unshift(
    item('UIAspectRatioConstraint', {
      AspectRatio: float(screen.box.width / screen.box.height),
      AspectType: token(ROBLOX_ENUMS.AspectType.FitWithinMaxSize),
      DominantAxis: token(ROBLOX_ENUMS.DominantAxis.Width)
    })
  )
  return {
    className: 'ScreenGui',
    properties: {
      Name: text(screen.name),
      ResetOnSpawn: bool(false),
      ScreenInsets: token(ROBLOX_ENUMS.ScreenInsets.CoreUISafeInsets),
      ZIndexBehavior: token(ROBLOX_ENUMS.ZIndexBehavior.Sibling)
    },
    children: [frame]
  }
}
