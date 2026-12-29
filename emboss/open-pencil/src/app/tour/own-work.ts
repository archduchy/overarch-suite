import { isEqual } from 'es-toolkit'

import type { Fill, SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import { AS_PICTURE, type PracticeLayers } from './document'

type Allowed = Partial<Record<keyof SceneNode, (node: SceneNode) => boolean>>

const any = () => true
/** Layout and fonts give these to a text by themselves; resizing one by hand sets more than that. */
const MEASURED: Allowed = { x: any, y: any, width: any, height: any }

/** One plain color, as the step asks for; a picture or a second fill is more than that. */
function isOneColor(fills: readonly Fill[]): boolean {
  return fills.length === 1 && fills[0].type === 'SOLID'
}

/** What the steps ask for, by layer; nothing else in the document changes because of the tour. */
function stepChanges(layers: PracticeLayers): Map<string, Allowed> {
  return new Map<string, Allowed>([
    // The height and the name follow the words.
    [layers.title, { text: any, height: any, name: ({ name, text }) => name === text }],
    [layers.word, MEASURED],
    [layers.button, { fills: ({ fills }) => isOneColor(fills) }],
    // Dragged off the screen, or onto the button, it belongs to something else.
    [layers.ball, { x: any, y: any, parentId: any }],
    [
      layers.screen,
      {
        exportSettings: ({ exportSettings }) =>
          exportSettings.length === 0 || isEqual(exportSettings, AS_PICTURE)
      }
    ]
  ])
}

/** What a document holds besides its layers. */
function besides(graph: SceneGraph) {
  const { variables, variableCollections, enabledLibraries, documentColorSpace, documentKind } =
    graph
  return { variables, variableCollections, enabledLibraries, documentColorSpace, documentKind }
}

/**
 * Watches the practice document for work of the person's own: anything in it that is not as the
 * tour made it, apart from what the steps ask for. The function returned says whether there is
 * any right now, so work the person took back no longer counts.
 */
export function watchOwnWork(graph: SceneGraph, layers: PracticeLayers): () => boolean {
  const nodes = structuredClone(graph.nodes)
  const rest = structuredClone(besides(graph))
  const allowed = stepChanges(layers)

  const withoutBall = ({ childIds }: SceneNode) => childIds.filter((id) => id !== layers.ball)

  function changed(before: SceneNode, after: SceneNode): boolean {
    const asked = allowed.get(after.id)
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof SceneNode>
    // `source` only lists which of the other fields were edited.
    keys.delete('source')
    if (!isEqual(withoutBall(before), withoutBall(after))) return true
    keys.delete('childIds')
    return [...keys].some((key) => !isEqual(before[key], after[key]) && !asked?.[key]?.(after))
  }

  return () => {
    if (graph.nodes.size !== nodes.size || graph.images.size > 0) return true
    for (const [id, after] of graph.nodes) {
      const before = nodes.get(id)
      if (!before || changed(before, after)) return true
    }
    return !isEqual(rest, besides(graph))
  }
}
