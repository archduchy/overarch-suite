import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import {
  buildLayerTreeModel,
  visibleLayerRows,
  type LayerRow
} from '@open-pencil/vue/primitives/LayerTree'

import { layerAboveLine } from '@/components/LayerTree/clip-between'

const LIST = { scrollTop: 0, rowHeight: 24 }

function tree() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const bottom = graph.createNode('RECTANGLE', page, { name: 'bottom' })
  const frame = graph.createNode('FRAME', page, { name: 'frame' })
  const inside = graph.createNode('RECTANGLE', frame.id, { name: 'inside' })
  const top = graph.createNode('RECTANGLE', page, { name: 'top' })
  const rows = (): LayerRow[] =>
    visibleLayerRows(buildLayerTreeModel(graph, page).items, new Set([frame.id]))
  return { graph, rows, bottom, frame, inside, top }
}

describe('the line between two layers in the list', () => {
  test('belongs to the upper of the two, also past the rows inside one', () => {
    const { graph, rows, frame, top } = tree()
    const listed = rows()
    expect(listed.map(({ node }) => node.name)).toEqual(['top', 'frame', 'inside', 'bottom'])
    expect(layerAboveLine(graph, listed, 22, LIST)).toBe(top.id)
    expect(layerAboveLine(graph, listed, 28, LIST)).toBe(top.id)
    expect(layerAboveLine(graph, listed, 72, LIST)).toBe(frame.id)
  })

  test('is not there in the middle of a row, at the ends, or between a frame and its layers', () => {
    const { graph, rows } = tree()
    for (const y of [1, 12, 36, 48, 95]) expect(layerAboveLine(graph, rows(), y, LIST)).toBeNull()
  })

  test('follows the scrolled list, but not under the row pinned over it', () => {
    const { graph, rows, frame } = tree()
    const scrolled = { scrollTop: 36, rowHeight: 24 }
    expect(layerAboveLine(graph, rows(), 36, scrolled)).toBe(frame.id)
    expect(layerAboveLine(graph, rows(), 4, scrolled)).toBeNull()
  })

  test('in a row of auto layout, where the first layer lies lowest, is the second one’s', () => {
    const { graph, rows, frame, inside } = tree()
    graph.updateNode(frame.id, { layoutMode: 'HORIZONTAL' })
    const second = graph.createNode('RECTANGLE', frame.id, { name: 'second' })
    const listed = rows()
    expect(listed.map(({ node }) => node.name)).toEqual([
      'top',
      'frame',
      'inside',
      'second',
      'bottom'
    ])
    expect(layerAboveLine(graph, listed, 72, LIST)).toBe(second.id)
    expect(inside.id).not.toBe(second.id)
  })
})
