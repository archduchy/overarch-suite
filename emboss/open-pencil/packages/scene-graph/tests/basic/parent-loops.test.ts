import { describe, expect, test } from 'bun:test'

import { lineage, openParentLoops, SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import {
  getAbsolutePosition,
  getParentToContainerMatrix
} from '@open-pencil/scene-graph/coordinate'
import { slotOwner, slotScope } from '@open-pencil/scene-graph/slots'
import {
  getNodeExplicitVariableModeId,
  variableBindingOwner
} from '@open-pencil/scene-graph/variables'

/** A walk with no end would hang the run, so lookups past any sensible number fail the test. */
class CountedNodes extends Map<string, SceneNode> {
  lookups = 0

  override get(id: string): SceneNode | undefined {
    if (++this.lookups > 10_000) throw new Error('The walk does not end')
    return super.get(id)
  }
}

/** Layers under the page, each inside the one before, the outermost then put in the innermost. */
function looped(depth: number) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const layers: SceneNode[] = []
  for (let index = 0; index < depth; index++) {
    const parentId = layers.at(-1)?.id ?? page.id
    layers.push(graph.createNode('GROUP', parentId, { name: `Layer ${index}`, x: 1, y: 2 }))
  }
  const [outer] = layers
  const inner = layers[depth - 1]
  const inside = graph.createNode('TEXT', inner.id, { name: 'Inside' })
  page.childIds = []
  outer.parentId = inner.id
  inner.childIds = [...inner.childIds, outer.id]
  graph.nodes = new CountedNodes(graph.nodes)
  return { graph, page, layers, inside }
}

describe('lineage', () => {
  test('names a layer and the layers above it, nearest first', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    let parentId = page.id
    const made = [graph.rootId, page.id]
    for (let index = 0; index < 100; index++) {
      parentId = graph.createNode('FRAME', parentId).id
      made.push(parentId)
    }
    const ids = lineage(graph, graph.getNode(parentId)).map(({ id }) => id)
    expect(ids).toEqual(made.toReversed())
    expect(lineage(graph, undefined)).toEqual([])
  })

  test.each([1, 2, 3, 16, 17, 40])('names each layer of a loop of %d once', (depth) => {
    const { graph, layers, inside } = looped(depth)
    const ids = layers.map(({ id }) => id).toReversed()
    expect(lineage(graph, inside).map(({ id }) => id)).toEqual([inside.id, ...ids])
    expect(lineage(graph, layers[depth - 1]).map(({ id }) => id)).toEqual(ids)
  })
})

describe('layers inside one another', () => {
  const walks: [string, (graph: SceneGraph, node: SceneNode) => unknown][] = [
    ['a place on the canvas', (graph, node) => getAbsolutePosition(node, graph)],
    ['the space of a container', (graph, node) => getParentToContainerMatrix(node, graph)],
    ['a slot around a layer', (graph, node) => slotScope(graph, node.id)],
    ['the component that owns slots', (graph, node) => slotOwner(graph, node)],
    ['a variable mode', (graph, node) => getNodeExplicitVariableModeId(graph, node.id, 'none')],
    ['the owner of a binding', (graph, node) => variableBindingOwner(graph, node)]
  ]
  test.each(walks)('%s is found without hanging', (_name, walk) => {
    for (const depth of [1, 2, 20]) {
      const { graph, inside } = looped(depth)
      expect(() => walk(graph, inside)).not.toThrow()
    }
  })

  test.each([1, 2, 20])('hang from the page again, a loop of %d with all inside it', (depth) => {
    const { graph, page, layers, inside } = looped(depth)
    const moved = openParentLoops(graph)
    const lowest = layers.map(({ id }) => id).toSorted()[0]
    expect(moved).toEqual([lowest])
    expect(page.childIds).toEqual([lowest])
    const shown = graph.flattenTree(page.id).map(({ node }) => node.id)
    expect(shown.toSorted()).toEqual([...layers, inside].map(({ id }) => id).toSorted())
    for (const node of graph.getAllNodes()) {
      for (const childId of node.childIds) expect(graph.getNode(childId)?.parentId).toBe(node.id)
    }
    expect(openParentLoops(graph)).toEqual([])
  })

  test('hang from the root where a document has no page', () => {
    const { graph, page, layers } = looped(2)
    graph.deleteNode(page.id)
    openParentLoops(graph)
    expect(graph.getNode(graph.rootId)?.childIds).toEqual([
      layers.map(({ id }) => id).toSorted()[0]
    ])
  })

  test('leave a sound document as it was', () => {
    const graph = new SceneGraph()
    const frame = graph.createNode('FRAME', graph.getPages()[0].id)
    graph.createNode('TEXT', frame.id)
    const before = structuredClone([...graph.getAllNodes()])
    expect(openParentLoops(graph)).toEqual([])
    expect([...graph.getAllNodes()]).toEqual(before)
  })
})
