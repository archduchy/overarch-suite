import type { SceneNode } from '@open-pencil/scene-graph'

import type { PicturePart } from './render'

/** Layers whose shape a Frame can have, so that only their look can make them a picture. */
const BOXES: ReadonlySet<SceneNode['type']> = new Set([
  'FRAME',
  'GROUP',
  'SECTION',
  'COMPONENT',
  'COMPONENT_SET',
  'INSTANCE',
  'RECTANGLE',
  'ROUNDED_RECTANGLE'
])

/** Why a layer is a picture in Roblox rather than an object with properties of its own. */
export function pictureReason(node: SceneNode, part: PicturePart): string {
  if (part.kind === 'children') return 'A mask cuts what it holds'
  if (part.kind === 'clipped') return 'What lies on it is clipped to its shape'
  if (node.fills.some(({ visible, type }) => visible && type === 'IMAGE')) return 'It has a picture'
  if (node.type === 'TEXT') return 'Its text has a look that Roblox text cannot have'
  if (!BOXES.has(node.type)) return 'Roblox has no object of its shape'
  return 'Roblox has no property for its fill, outline, or effects'
}

/** Why the background is one. */
export const SCENERY_REASON = 'What never changes is drawn at once behind the rest'
