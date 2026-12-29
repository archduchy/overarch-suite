import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { effectScope, shallowReactive, type EffectScope } from 'vue'

import { createDefaultEditorState, createEditor, type Editor } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'

import { useLayerTreeRows } from '#vue/primitives/LayerTree/rows'

let editor: Editor
let scope: EffectScope
let rows: ReturnType<typeof useLayerTreeRows>

beforeEach(() => {
  const graph = new SceneGraph()
  editor = createEditor({
    graph,
    state: shallowReactive(createDefaultEditorState(graph.getPages()[0].id))
  })
  scope = effectScope()
  scope.run(() => (rows = useLayerTreeRows(editor)))
})

afterEach(() => {
  scope.stop()
  editor.dispose()
})

const visibleIds = () => rows.visibleRows.value.map((row) => row.node.id)

describe('opening and closing with everything inside', () => {
  async function nested() {
    const page = editor.state.currentPageId
    const create = (parentId: string) => editor.graph.createNode('FRAME', parentId, {}).id
    const outer = create(page)
    const middle = create(outer)
    const inner = create(middle)
    const leaf = create(inner)
    const other = create(page)
    const otherLeaf = create(other)
    // The rows list new layers in the next task.
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    return { outer, middle, inner, leaf, other, otherLeaf }
  }

  test('opens every level of a closed layer, and no other layer', async () => {
    const { outer, middle, inner, leaf, other } = await nested()
    rows.toggleSubtree(outer)
    expect(visibleIds()).toEqual([other, outer, middle, inner, leaf])
  })

  test('closes every level of an open layer, so opening it again shows one level', async () => {
    const { outer, middle, other, otherLeaf } = await nested()
    rows.expandNode(other)
    rows.toggleSubtree(outer)
    rows.toggleSubtree(outer)
    expect(visibleIds()).toEqual([other, otherLeaf, outer])
    rows.expandNode(outer)
    expect(visibleIds()).toEqual([other, otherLeaf, outer, middle])
  })
})
