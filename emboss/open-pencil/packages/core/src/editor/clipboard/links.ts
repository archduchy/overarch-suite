import { mapValues } from 'es-toolkit/object'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { mapLinkTargets } from '@open-pencil/scene-graph/prototype'

/** A layer copied, in the document or on the clipboard, with the layers inside it. */
interface CopiedLayer {
  readonly id: string
  readonly children?: readonly CopiedLayer[]
}

/** A layer of the document as one copied, reading its layers when they are asked for. */
export function copiedLayer(graph: SceneGraph, id: string): CopiedLayer {
  return {
    id,
    get children() {
      return (graph.getNode(id)?.childIds ?? []).map((childId) => copiedLayer(graph, childId))
    }
  }
}

/** Adds each layer of `source` and the one at the same place in its copy `copyId` to `copies`. */
export function pairCopies(
  graph: SceneGraph,
  source: CopiedLayer,
  copyId: string,
  copies: Map<string, string>
): void {
  copies.set(source.id, copyId)
  const children = graph.getNode(copyId)?.childIds ?? []
  for (const [index, child] of (source.children ?? []).entries())
    if (index in children) pairCopies(graph, child, children[index], copies)
}

/**
 * The instance-swap properties of a pasted layer, naming the pasted components: what a component
 * offers by default, and what an instance is set to. A file is read by these, so one left naming
 * the copied component would show that again after a save.
 */
export function remapSwapValues(
  source: Pick<SceneNode, 'componentPropertyDefinitions' | 'componentPropertyAssignments'>,
  remap: (id: string) => string,
  isSwapProperty: (propertyId: string) => boolean
): Pick<SceneNode, 'componentPropertyDefinitions' | 'componentPropertyAssignments'> {
  return {
    componentPropertyDefinitions: source.componentPropertyDefinitions.map((definition) =>
      definition.type === 'INSTANCE_SWAP' && definition.defaultValue
        ? { ...definition, defaultValue: remap(definition.defaultValue) }
        : definition
    ),
    componentPropertyAssignments: mapValues(source.componentPropertyAssignments, (value, id) =>
      isSwapProperty(id) ? remap(value) : value
    )
  }
}

/**
 * Sends the prototype links between layers copied together to the copies, as Figma's do; a copy's
 * links inside itself already do, and ones to layers left out keep going there.
 */
export function linkCopies(
  graph: SceneGraph,
  copied: ReadonlyArray<readonly [fromId: string, toId: string]>
): void {
  if (copied.length < 2) return
  const copies = new Map<string, string>()
  for (const [from, to] of copied) pairCopies(graph, copiedLayer(graph, from), to, copies)
  for (const id of copies.values()) {
    const node = graph.getNode(id)
    if (!node) continue
    const interactions = mapLinkTargets(node.interactions, (target) => copies.get(target) ?? target)
    if (interactions !== node.interactions) graph.updateNode(id, { interactions })
  }
}
