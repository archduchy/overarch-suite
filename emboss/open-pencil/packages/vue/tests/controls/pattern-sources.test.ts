import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import { patternSourceLayers } from '#vue/controls/fill/pattern'

describe('pattern source layers', () => {
  test('leaves out the filled layer and the layers holding it', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const frame = graph.createNode('FRAME', page, { name: 'Frame' })
    const filled = graph.createNode('RECTANGLE', frame.id, { name: 'Filled' })
    const tile = graph.createNode('RECTANGLE', frame.id, { name: 'Tile' })
    graph.createNode('COMPONENT', page, { name: 'Dot' })

    const names = patternSourceLayers(graph, page, [filled.id]).map((node) => node.name)
    expect(names).toEqual(['Dot', tile.name])
  })
})
