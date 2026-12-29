import type { SceneNode } from '@open-pencil/scene-graph'

import type { EditorCommandMapOptions } from './context'

/** The layer Use as mask acts on: the bottom one of selected siblings, as in Figma. */
export function selectedMaskTarget(nodes: SceneNode[], editor: EditorCommandMapOptions['editor']) {
  if (nodes.length === 0) return null
  if (nodes.length === 1) return nodes[0]

  const [first] = nodes
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const selectedParents = new Set(nodes.map((node) => node.parentId))
  if (selectedParents.size !== 1) return first
  const parentId = first.parentId
  if (!parentId) return first

  for (const sibling of editor.graph.getChildren(parentId)) {
    const selected = byId.get(sibling.id)
    if (selected) return selected
  }
  return first
}

/** Adds auto layout to a lone frame or main component itself, and wraps anything else, as in Figma. */
export function addAutoLayoutToSelection(editor: EditorCommandMapOptions['editor']) {
  const [node, ...others] = editor.getSelectedNodes()
  const takesFlow = node?.type === 'FRAME' || node?.type === 'COMPONENT'
  if (takesFlow && others.length === 0 && node.layoutMode === 'NONE') editor.addAutoLayout(node.id)
  else editor.wrapInAutoLayout()
}
