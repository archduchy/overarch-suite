import type { SceneNode } from '@open-pencil/scene-graph'

import { ROBLOX_ENUMS } from '#core/io/formats/roblox/file/enums'
import { float, token, type RobloxProperties } from '#core/io/formats/roblox/file/values'
import type { PlacedPicture } from '#core/io/formats/roblox/pictures/render'
import { robloxSettings } from '#core/io/formats/roblox/settings'

import type { Placement } from './place'

/** Whether a layer's own look is a picture whose corners keep their size. */
export const isSliced = (node: SceneNode, place: Placement | null) =>
  robloxSettings(node).slice !== undefined && place?.rotation === 0 && !place.mirrored

/** What makes a picture of a layer in `place` stretch between its cuts alone. */
export function sliceProperties(
  node: SceneNode,
  { box: at }: Placement,
  { picture, box }: PlacedPicture
): RobloxProperties {
  const { slice } = robloxSettings(node)
  if (!slice) return {}
  const across = picture.width / box.width
  const down = picture.height / box.height
  // A shadow or an outline reaches past the layer, and its corners do too.
  const left = Math.round((at.x - box.x + slice.left) * across)
  const top = Math.round((at.y - box.y + slice.top) * down)
  const right = Math.round((at.x + at.width - slice.right - box.x) * across)
  const bottom = Math.round((at.y + at.height - slice.bottom - box.y) * down)
  if (right <= left || bottom <= top) return {}
  return {
    ScaleType: token(ROBLOX_ENUMS.ScaleType.Slice),
    SliceCenter: {
      type: 'Rect',
      value: { x: left, y: top, width: right - left, height: bottom - top }
    },
    SliceScale: float(1 / across)
  }
}
