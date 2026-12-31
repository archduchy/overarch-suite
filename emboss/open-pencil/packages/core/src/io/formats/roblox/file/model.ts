import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

import type { RobloxExportOptions, RobloxObject } from '#core/io/formats/roblox/types'

import { ROBLOX_ENUMS } from './enums'
import { inPixels, modifierInPixels } from './offsets'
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

/** How the lengths of an object and of what it holds are written. */
interface Lengths {
  pictureIds: ReadonlyMap<string, string> | undefined
  offsets: boolean
  /** Design pixels per pixel of an offset: the `UIScale`s of all that holds the object. */
  unit: number
}

/** Where a box is and how large, as `UDim2`s: shares of its holder, or pixels from its anchor. */
function placeProperties(
  { box, anchor }: RobloxObject,
  holder: Rect,
  scale: number,
  { offsets, unit }: Lengths
): RobloxProperties {
  const { position, size } = placeIn(box, holder, anchor)
  if (!offsets)
    return {
      Position: shares(position.x, position.y),
      Size: shares(size.x / scale, size.y / scale)
    }
  const from = (share: number, start: number, whole: number) => ({
    scale: start,
    offset: ((share - start) * whole) / unit
  })
  return {
    Position: {
      type: 'UDim2',
      value: {
        x: from(position.x, anchor.x, holder.width),
        y: from(position.y, anchor.y, holder.height)
      }
    },
    Size: {
      type: 'UDim2',
      value: {
        x: { scale: 0, offset: box.width / unit / scale },
        y: { scale: 0, offset: box.height / unit / scale }
      }
    }
  }
}

/** The size of an object's letters, which every `UIScale` round it makes larger. */
function letterSize({ properties }: RobloxObject, unit: number): RobloxProperties {
  if (!Object.hasOwn(properties, 'TextSize') || properties.TextSize.type !== 'float') return {}
  return { TextSize: float(properties.TextSize.value / unit) }
}

/** What an object placed by pixels has in pixels besides its place. */
function pixelProperties(
  { box, text: facts, properties, modifiers }: RobloxObject,
  unit: number
): RobloxProperties {
  const changed: RobloxProperties = {}
  if (Object.hasOwn(properties, 'CanvasSize'))
    changed.CanvasSize = inPixels(properties.CanvasSize, { x: box.width, y: box.height }, unit)
  // A box in whole pixels would shrink a line that fits it, so a line has its own size.
  if (facts && !modifiers.some(({ className }) => className === 'UITextSizeConstraint'))
    changed.TextScaled = bool(false)
  return changed
}

const BUTTONS: ReadonlySet<RobloxObject['className']> = new Set(['TextButton', 'ImageButton'])

/** What a button does by itself and a design does not show. */
function buttonProperties({ className, text: facts }: RobloxObject): RobloxProperties {
  if (!BUTTONS.has(className)) return {}
  return {
    AutoButtonColor: bool(false),
    ...(className === 'TextButton' && !facts && { Text: text('') })
  }
}

const ratioItem = ({ width, height }: Rect) =>
  item('UIAspectRatioConstraint', {
    AspectRatio: float(width / height),
    AspectType: token(ROBLOX_ENUMS.AspectType.FitWithinMaxSize),
    DominantAxis: token(ROBLOX_ENUMS.DominantAxis.Width)
  })

function objectItem(
  object: RobloxObject,
  holder: Rect,
  layer: number,
  lengths: Lengths
): RobloxItem {
  const { picture, settings = {}, box } = object
  const { uiScale = 1, keepsRatio = false, sizes } = settings
  const own = sizes === undefined ? lengths : { ...lengths, offsets: sizes === 'offset' }
  const inside = { ...own, unit: own.unit * uiScale }
  const properties: RobloxProperties = {
    Name: text(object.name),
    AnchorPoint: vector(object.anchor.x, object.anchor.y),
    ...placeProperties(object, holder, uiScale, own),
    ZIndex: int(layer),
    LayoutOrder: int(object.order),
    BorderSizePixel: int(0),
    ...(object.rotation !== 0 && { Rotation: float(object.rotation) }),
    ...object.properties,
    ...buttonProperties(object),
    ...letterSize(object, inside.unit),
    ...(own.offsets && pixelProperties(object, inside.unit))
  }
  if (picture) {
    const id = lengths.pictureIds?.get(picture.name)
    properties.ImageContent = { type: 'Content', value: id ? assetAddress(id) : null }
  }
  return {
    className: object.className,
    properties,
    ...(picture && { attributes: { [PICTURE_ATTRIBUTE]: picture.name } }),
    children: [
      ...(keepsRatio ? [ratioItem(box)] : []),
      ...(uiScale === 1 ? [] : [item('UIScale', { Scale: float(uiScale) })]),
      ...objectModifiers(object, inside),
      ...childItems(object, inside)
    ]
  }
}

/** A text's largest and smallest size, before every `UIScale` round it. */
function letterLimits(modifier: RobloxItem, unit: number): RobloxItem {
  if (modifier.className !== 'UITextSizeConstraint' || unit === 1) return modifier
  const properties: RobloxProperties = {}
  for (const [name, value] of Object.entries(modifier.properties))
    properties[name] = value.type === 'int' ? int(Math.max(1, value.value / unit)) : value
  return { ...modifier, properties }
}

function objectModifiers(object: RobloxObject, { offsets, unit }: Lengths): RobloxItem[] {
  const all = [...(object.list?.items ?? []), ...object.modifiers].map((modifier) =>
    letterLimits(modifier, unit)
  )
  if (!offsets) return all
  const { box, list, text: facts, properties } = object
  const textSize = facts && properties.TextSize.type === 'float' ? properties.TextSize.value : null
  const content = list?.content ?? box
  const frame = { box, content, padded: list?.canvas ?? box, textSize, unit }
  return all.map((modifier) => modifierInPixels(modifier, frame))
}

function childItems(object: RobloxObject, lengths: Lengths): RobloxItem[] {
  const holder = object.list?.content ?? object.box
  return object.children.map((child, index) => objectItem(child, holder, index + 1, lengths))
}

const MIDDLE = [0.5, 0.5] as const

/**
 * The exported screen as a `ScreenGui`. Everything in it is a share of the frame it is in unless a
 * layer says otherwise, and the outermost then keeps the design's proportions, so it looks the same
 * on every screen size.
 */
export function screenItem(
  screen: RobloxObject,
  { pictureIds }: Pick<RobloxExportOptions, 'pictureIds'>
): RobloxItem {
  const { settings = {}, box } = screen
  const offsets = settings.sizes === 'offset'
  const [x, y] = settings.anchor ?? MIDDLE
  const frame = objectItem(
    { ...screen, anchor: { x, y }, settings: { ...settings, keepsRatio: !offsets } },
    box,
    1,
    { pictureIds, offsets, unit: 1 }
  )
  frame.properties.Name = text('Screen')
  frame.properties.Position = shares(x, y)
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
