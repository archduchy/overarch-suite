import type { NodeType, SceneNode } from '@open-pencil/scene-graph'
import { readIcon } from '@open-pencil/scene-graph/icons'
import { cycleSafeParent } from '@open-pencil/scene-graph/instances'
import type { Size, Vector } from '@open-pencil/scene-graph/primitives'

import {
  indexAboveSelection,
  parentLocalPoint,
  resolvePasteTarget
} from '#core/editor/clipboard/paste/target'
import type { EditorContext } from '#core/editor/types'

/** Containers of one kind of layer, or of the parts of one drawing, which take no other layers. */
const NOT_INSERTED_INTO = new Set<NodeType>([
  'BOOLEAN_OPERATION',
  'COMPONENT_SET',
  'SLIDE_ROW',
  'SLIDE_GRID'
])

/** Where a new layer goes: its parent, its place among the children, and its position there. */
export interface InsertionPlace extends Vector {
  parentId: string
  /** Undefined on top of the parent's children. */
  index: number | undefined
}

/** Where along one axis a layer centred on `center` starts, or centred in a parent it misses. */
function startInParent(center: number, size: number, parentSize: number): number {
  const start = center - size / 2
  return start >= 0 && start + size <= parentSize ? start : (parentSize - size) / 2
}

/**
 * Where every insert command puts a new layer of `size`, as Figma does and by the rule paste
 * follows (`resolvePasteTarget`): inside the selected frame, or beside the selected layer, directly
 * above it. `center`, the middle of the view, is where it goes in a parent that has it there; one
 * scrolled away takes it in its own middle. `componentIds` are the components an instance brings
 * along, which are never put inside themselves.
 */
export function insertionPlace(
  ctx: Pick<EditorContext, 'graph' | 'state'>,
  size: Size,
  center: Vector,
  componentIds: readonly string[] = []
): InsertionPlace {
  const { graph } = ctx
  const target = resolvePasteTarget(ctx)
  const takesLayers = (node: SceneNode) => !NOT_INSERTED_INTO.has(node.type) && !readIcon(node)
  const parentId = cycleSafeParent(
    graph,
    graph.closest(target, takesLayers)?.id ?? target,
    componentIds
  )
  const index = indexAboveSelection(ctx, parentId)
  const parent = graph.getNode(parentId)
  if (!parent || parent.type === 'CANVAS') {
    return { parentId, index, x: center.x - size.width / 2, y: center.y - size.height / 2 }
  }
  const local = parentLocalPoint(ctx, parentId, center.x, center.y)
  return {
    parentId,
    index,
    x: startInParent(local.x, size.width, parent.width),
    y: startInParent(local.y, size.height, parent.height)
  }
}
