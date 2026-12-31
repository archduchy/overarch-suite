import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'

import { robloxSettings } from '#core/io/formats/roblox/settings'
import type { RobloxObject } from '#core/io/formats/roblox/types'

import { holderFor } from './objects'

const BUTTON_CLASSES: Partial<Record<RobloxObject['className'], RobloxObject['className']>> = {
  Frame: 'TextButton',
  TextLabel: 'TextButton',
  ImageLabel: 'ImageButton'
}

/** Makes the layer's own object a button: the outermost that can be one. */
function makeButton(nodeId: string, object: RobloxObject): void {
  const button = BUTTON_CLASSES[object.className]
  if (button) object.className = button
  else for (const child of object.children) if (child.nodeId === nodeId) makeButton(nodeId, child)
}

/** What a layer became, as one object with what someone chose for it. */
export function settle(graph: SceneGraph, node: SceneNode, made: RobloxObject[]): RobloxObject[] {
  const { sizes, anchor, keepsRatio, uiScale, button } = robloxSettings(node)
  if (made.length === 0 || (!sizes && !anchor && !keepsRatio && !uiScale && !button)) return made
  const object =
    made.length === 1
      ? made[0]
      : { ...holderFor(node, getAxisAlignedWorldBounds(node, graph)), children: made }
  if (made.length > 1)
    made.forEach((child, index) => {
      child.order = index + 1
    })
  if (anchor) object.anchor = { x: anchor[0], y: anchor[1] }
  object.settings = { sizes, anchor, keepsRatio, uiScale }
  if (button) makeButton(node.id, object)
  return [object]
}
