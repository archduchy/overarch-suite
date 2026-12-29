import { groupBy, partition } from 'es-toolkit'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  getAxisAlignedBoundsInParent,
  getParentToContainerMatrix
} from '@open-pencil/scene-graph/coordinate'
import { layerMoves } from '@open-pencil/scene-graph/generated'
import { flowChildren, inLayoutFlow } from '@open-pencil/scene-graph/layout'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { takesOwnPlacement } from '@open-pencil/scene-graph/slots'

import type { EditorStore } from '@/app/editor/active-store'

import { editPicked, type AskOutcome } from './picked'

interface LayerChange {
  id: string
  changes: Partial<SceneNode>
}

/** Moves smaller than this are no move: the layers are in the middle already. */
const SAME_PLACE = 0.5

function parentOf(store: EditorStore, node: SceneNode): SceneNode | undefined {
  return node.parentId ? store.graph.getNode(node.parentId) : undefined
}

/** The frame, slide or page a layer sits in, looking past the groups around it. */
function containerOf(store: EditorStore, node: SceneNode): SceneNode | undefined {
  return store.graph.closest(
    node.parentId ?? store.state.currentPageId,
    ({ type }) => type !== 'GROUP' && type !== 'BOOLEAN_OPERATION'
  )
}

/** The middle of the container, in its own coordinates; a page has none, so what is on screen. */
function middleOf(store: EditorStore, container: SceneNode): Vector {
  if (container.type !== 'CANVAS') return { x: container.width / 2, y: container.height / 2 }
  const { x, y } = store.viewportCanvasCenter()
  return store.screenToCanvas(x, y)
}

/** Moves layers of one container to its middle together, keeping how they sit to each other. */
function moveToMiddle(store: EditorStore, container: SceneNode, nodes: SceneNode[]): LayerChange[] {
  const box = getAxisAlignedBoundsInParent(nodes, container.id, store.graph)
  const middle = middleOf(store, container)
  const x = Math.round(middle.x - box.width / 2) - box.x
  const y = Math.round(middle.y - box.height / 2) - box.y
  if (Math.abs(x) < SAME_PLACE && Math.abs(y) < SAME_PLACE) return []
  return nodes.flatMap((node) => {
    // A layer in a turned group moves along the group's own axes.
    const toParent = Matrix.invert(getParentToContainerMatrix(node, store.graph))
    if (!toParent) return []
    const from = Matrix.mapPoint(toParent, { x: 0, y: 0 })
    const to = Matrix.mapPoint(toParent, { x, y })
    return [{ id: node.id, changes: { x: node.x + to.x - from.x, y: node.y + to.y - from.y } }]
  })
}

/** Whether a layer reaches from edge to edge across its layout, and so is in the middle anyway. */
function fillsAcross(parent: SceneNode, { layoutAlignSelf }: SceneNode): boolean {
  if (layoutAlignSelf === 'AUTO') return parent.counterAxisAlign === 'STRETCH'
  return layoutAlignSelf === 'STRETCH'
}

/**
 * Centres layers an auto layout places. When they are all it holds, the layout itself centres
 * them; with others beside them only these move, across the direction the layout runs in, so the
 * others stay where they are.
 */
function centreInFlow(store: EditorStore, parent: SceneNode, nodes: SceneNode[]): LayerChange[] {
  if (flowChildren(store.graph, parent).length > nodes.length || parent.layoutMode === 'GRID') {
    return nodes
      .filter((node) => !fillsAcross(parent, node) && node.layoutAlignSelf !== 'CENTER')
      .map((node) => ({ id: node.id, changes: { layoutAlignSelf: 'CENTER' } }))
  }
  // Layers spread from edge to edge stay spread.
  const primaryAxisAlign =
    parent.primaryAxisAlign === 'SPACE_BETWEEN' && nodes.length > 1 ? 'SPACE_BETWEEN' : 'CENTER'
  if (parent.primaryAxisAlign === primaryAxisAlign && parent.counterAxisAlign === 'CENTER') {
    return []
  }
  return [{ id: parent.id, changes: { primaryAxisAlign, counterAxisAlign: 'CENTER' } }]
}

/** Puts the picked layers in the middle of the frame or slide they are in, as one undo step. */
export function centreOnPage(store: EditorStore, label: string): AskOutcome {
  const takesPlace = (node: SceneNode) =>
    layerMoves(node) && node.type !== 'CONNECTOR' && takesOwnPlacement(store.graph, node)
  return editPicked(store, takesPlace, (nodes) => {
    const [placed, free] = partition(nodes, (node) => {
      const parent = parentOf(store, node)
      return parent !== undefined && parent.layoutMode !== 'NONE' && inLayoutFlow(node)
    })
    const inFlow = Object.values(groupBy(placed, (node) => node.parentId ?? '')).flatMap(
      (siblings) => {
        const parent = parentOf(store, siblings[0])
        return parent ? centreInFlow(store, parent, siblings) : []
      }
    )
    const moved = Object.values(
      groupBy(free, (node) => containerOf(store, node)?.id ?? '')
    ).flatMap((together) => {
      const container = containerOf(store, together[0])
      return container ? moveToMiddle(store, container, together) : []
    })
    const changes = [...inFlow, ...moved]
    if (changes.length === 0) return 'already'
    store.editTogether(label, () => {
      for (const { id, changes: change } of changes) store.updateNodeWithUndo(id, change, label)
    })
    return 'done'
  })
}
