import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { layerRotates } from '@open-pencil/scene-graph/generated'
import { takesOwnPlacement } from '@open-pencil/scene-graph/slots'

/**
 * Whether a layer turns by its handles: a sticky note stays upright, a connector follows its
 * ends, and a layer an instance shows of its component keeps the component's turn.
 */
export function turnsByHandles(editor: Editor, node: SceneNode): boolean {
  return layerRotates(node) && takesOwnPlacement(editor.graph, node)
}
