import type { SceneNode } from '@open-pencil/scene-graph'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import { float, token } from '#core/io/formats/roblox/file/values'
import type { PlacedPicture } from '#core/io/formats/roblox/pictures/render'
import type { RobloxObject } from '#core/io/formats/roblox/types'

import { anchorOf } from './place'

type ObjectParts = Pick<RobloxObject, 'className' | 'role' | 'box'> & Partial<RobloxObject>

/** An object for `node`, upright and empty unless `parts` say otherwise. */
export function objectFor(node: SceneNode, parts: ObjectParts): RobloxObject {
  return {
    nodeId: node.id,
    name: node.name,
    rotation: 0,
    anchor: anchorOf(node),
    properties: {},
    modifiers: [],
    children: [],
    order: 0,
    ...parts
  }
}

/** A see-through box that only holds other objects. */
export function holderFor(node: SceneNode, box: Rect): RobloxObject {
  return objectFor(node, {
    className: 'Frame',
    role: 'box',
    box,
    properties: { BackgroundTransparency: float(1) }
  })
}

/** What an object showing a picture has besides its place. */
export function pictureParts(
  { picture, box }: PlacedPicture,
  opacity: number
): Pick<RobloxObject, 'className' | 'box' | 'picture' | 'properties'> {
  return {
    className: 'ImageLabel',
    box,
    picture,
    properties: {
      BackgroundTransparency: float(1),
      ImageTransparency: float(1 - opacity),
      ScaleType: token(ROBLOX_ENUMS.ScaleType.Stretch)
    }
  }
}

export function pictureFor(node: SceneNode, placed: PlacedPicture, opacity: number): RobloxObject {
  return objectFor(node, { role: 'picture', ...pictureParts(placed, opacity) })
}

/** What a group's holder reaches past its contents, whose soft edges it would cut otherwise. */
const GROUP_MARGIN = 1

/** `objects` as one that fades as a whole. */
export function fadedGroup(
  node: SceneNode,
  bounds: Rect,
  objects: RobloxObject[],
  opacity: number
): RobloxObject {
  return objectFor(node, {
    className: 'CanvasGroup',
    role: 'group',
    box: {
      x: Math.floor(bounds.x) - GROUP_MARGIN,
      y: Math.floor(bounds.y) - GROUP_MARGIN,
      width: Math.ceil(bounds.width) + 2 * GROUP_MARGIN + 1,
      height: Math.ceil(bounds.height) + 2 * GROUP_MARGIN + 1
    },
    properties: { BackgroundTransparency: float(1), GroupTransparency: float(1 - opacity) },
    children: objects
  })
}
