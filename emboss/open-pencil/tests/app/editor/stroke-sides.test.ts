import { describe, expect, test } from 'bun:test'

import { shallowRef } from 'vue'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'

import { useStrokeSides } from '@/app/editor/stroke-sides'

const graph = new SceneGraph()
const page = graph.getPages()[0].id
const layer = (independentStrokeWeights: boolean) =>
  graph.createNode('RECTANGLE', page, { independentStrokeWeights })

/** The panel over some layers, and what it asks of them. */
function panel(...selected: SceneNode[]) {
  const nodes = shallowRef<readonly SceneNode[]>(selected)
  const asked: string[] = []
  return { nodes, asked, sides: useStrokeSides(nodes, (side) => asked.push(side)) }
}

describe('the sides of a stroke', () => {
  test('open with a weight each, and close to one again', () => {
    const node = layer(false)
    const { nodes, asked, sides } = panel(node)
    sides.toggle()
    expect(asked).toEqual(['CUSTOM'])
    nodes.value = [layer(true)]
    expect(sides.shown.value).toBe(true)
    sides.toggle()
    expect(asked).toEqual(['CUSTOM', 'ALL'])
    expect(sides.shown.value).toBe(false)
  })

  test('are not shown for a layer that has one weight all round', () => {
    const { nodes, asked, sides } = panel(layer(true))
    sides.toggle()
    expect(sides.shown.value).toBe(true)
    // Its own weights would be zeros here, and typing one would take the other sides away.
    nodes.value = [layer(false)]
    expect(sides.shown.value).toBe(false)
    nodes.value = [layer(true), layer(false)]
    expect(sides.shown.value).toBe(false)

    // The button then opens them on the first press.
    nodes.value = [layer(false)]
    sides.toggle()
    expect(asked).toEqual(['CUSTOM'])
  })

  test('are offered only where every layer can have them', () => {
    const { nodes, sides } = panel()
    expect(sides.offered.value).toBe(false)
    nodes.value = [layer(true)]
    expect(sides.offered.value).toBe(true)
    nodes.value = [layer(true), graph.createNode('ELLIPSE', page, {})]
    expect(sides.offered.value).toBe(false)
  })
})
