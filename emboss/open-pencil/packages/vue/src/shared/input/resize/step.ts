import { compact } from 'es-toolkit'

import { getNodeEditCapability, type Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { enforcedAspectRatio, sizeKeepingAspectRatio } from '@open-pencil/scene-graph/layout'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

import {
  applyResizedRect,
  commitResizePreview,
  scaledChanges
} from '#vue/shared/input/resize/apply'
import { roundsToPixels, wholePixels } from '#vue/shared/input/resize/snap'
import { createResizeDrag, resizesByHandles } from '#vue/shared/input/resize/start'

type Size = Pick<Rect, 'width' | 'height'>

/** A side `by` longer, at least one unit long; a line's missing side stays missing. */
function longer(side: number, by: number): number {
  return side === 0 || by === 0 ? side : Math.max(Math.min(side, 1), side + by)
}

/** The size a key gives a layer; one locked to its ratio keeps it, as a handle does. */
function steppedSize(node: SceneNode, by: Vector, editor: Editor): Size {
  const width = longer(node.width, by.x)
  const height = longer(node.height, by.y)
  const ratio = enforcedAspectRatio(node)
  if (ratio === null || (width === node.width && height === node.height)) return { width, height }
  const lands = roundsToPixels(editor) ? wholePixels : (size: number) => size
  return by.x === 0
    ? { width: lands(sizeKeepingAspectRatio(ratio, 'height', height).width), height }
    : { width, height: lands(sizeKeepingAspectRatio(ratio, 'width', width).height) }
}

/**
 * Makes each selected layer `by.x` wider and `by.y` taller, or smaller when negative, as typing its
 * new W or H does: its corner stays and the layers inside follow their constraints. One undo step
 * for all of them, which joins the step before it with the same `coalesceKey`, as a held key's do.
 */
export function resizeSelectionBy(editor: Editor, by: Vector, coalesceKey: string) {
  const steps = compact([...editor.state.selectedIds].map((id) => editor.graph.getNode(id)))
    .filter((node) => !node.locked && resizesByHandles(editor, node))
    .map((node) => ({
      node,
      size: steppedSize(node, by, editor),
      drag: createResizeDrag(node, 'se', 0, 0, editor)
    }))
    .filter(({ node, size }) => size.width !== node.width || size.height !== node.height)
  // Refused before anything changes, as the commit would refuse it after.
  const editable = steps.every(({ drag }) =>
    [drag.nodeId, ...(drag.origChildren?.keys() ?? [])].every(
      (id) => getNodeEditCapability(editor.graph, id).editable
    )
  )
  if (!editable) {
    editor.reportRefusedEdit()
    return
  }
  if (steps.length === 0) return
  editor.undo.runBatch(
    'Resize',
    () => {
      for (const { node, size, drag } of steps) {
        const rect = { ...drag.origRect, ...size }
        applyResizedRect(drag, node, rect, scaledChanges(drag, node, rect), editor)
        commitResizePreview(drag, editor)
      }
    },
    coalesceKey
  )
  editor.requestRender()
}
