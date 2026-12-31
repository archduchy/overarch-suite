import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { clippedAmong, clippedChildren, clipRuns } from '@open-pencil/scene-graph/masks'
import { withClipToBelow } from '@open-pencil/scene-graph/pictures'

/** Runs of a row written bottom to top: `c` is a clipped layer, `M` a mask, all else a plain one. */
const runsOf = (row: string) =>
  clipRuns(
    row.split(''),
    (layer) => layer === 'c',
    (layer) => layer === 'M'
  )

describe('clip runs', () => {
  test('give every clipped layer in a row the same base', () => {
    expect(runsOf('abccc')).toEqual([{ base: 1, end: 5 }])
    expect(runsOf('accbc')).toEqual([
      { base: 0, end: 3 },
      { base: 3, end: 5 }
    ])
  })

  test('are none without clipped layers', () => {
    expect(runsOf('')).toEqual([])
    expect(runsOf('ab')).toEqual([])
    expect(runsOf('aMb')).toEqual([])
  })

  test('take a clipped layer with nothing below as the base', () => {
    expect(runsOf('c')).toEqual([])
    expect(runsOf('ccc')).toEqual([{ base: 0, end: 3 }])
  })

  test('do not reach across a mask', () => {
    expect(runsOf('acMcc')).toEqual([
      { base: 0, end: 2 },
      { base: 3, end: 5 }
    ])
    expect(runsOf('aMc')).toEqual([])
    expect(runsOf('Mac')).toEqual([{ base: 1, end: 3 }])
  })
})

describe('clipped children', () => {
  function scene() {
    const graph = new SceneGraph()
    const group = graph.createNode('GROUP', graph.getPages()[0].id)
    const add = (changes: Partial<SceneNode> = {}, isClipped = false) => {
      const node = graph.createNode('RECTANGLE', group.id, changes)
      if (isClipped) graph.updateNode(node.id, { pluginData: withClipToBelow(node, true) })
      return node.id
    }
    const read = () => clippedChildren(graph, graph.getNode(group.id)?.childIds ?? [])
    return { graph, group, add, read }
  }

  test('are read inside a group, from the flag on each layer', () => {
    const { add, read } = scene()
    const lone = add()
    expect(read()).toBeNull()
    const base = add()
    const first = add({}, true)
    const second = add({}, true)
    const above = add()
    expect(read()).toEqual({
      bases: [lone, base, above],
      over: new Map([[base, [first, second]]]),
      clipped: new Set([first, second])
    })
  })

  test('stay with a hidden base', () => {
    const { add, read } = scene()
    const below = add()
    const base = add({ visible: false })
    const clipped = add({}, true)
    expect(read()).toEqual({
      bases: [below, base],
      over: new Map([[base, [clipped]]]),
      clipped: new Set([clipped])
    })
  })

  test('count a hidden mask as a layer and a shown one as the end of a run', () => {
    const { graph, add, read } = scene()
    const mask = add({ isMask: true, visible: false })
    const clipped = add({}, true)
    expect(read()?.over).toEqual(new Map([[mask, [clipped]]]))
    graph.updateNode(mask, { visible: true })
    expect(read()).toBeNull()
  })

  test('look through a slice, which draws nothing', () => {
    const { graph, group, add, read } = scene()
    const base = add()
    const slice = graph.createNode('SLICE', group.id).id
    const clipped = add({}, true)
    expect(read()).toEqual({
      bases: [base, slice],
      over: new Map([[base, [clipped]]]),
      clipped: new Set([clipped])
    })
  })

  test('are none for a flag on the lowest layer alone', () => {
    const { add, read } = scene()
    add({}, true)
    add()
    expect(read()).toBeNull()
  })
})

describe('clipped layers among picked ones', () => {
  function scene() {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const row = (parentId: string, count: number) =>
      Array.from({ length: count }, (_, i) => {
        const node = graph.createNode('RECTANGLE', parentId)
        if (i > 0) graph.updateNode(node.id, { pluginData: withClipToBelow(node, true) })
        return node.id
      })
    return { graph, page, row }
  }

  test('keep the base they have in the document, in any order and depth', () => {
    const { graph, page, row } = scene()
    const [base, first, second] = row(page, 3)
    const [inner, over] = row(graph.createNode('FRAME', page).id, 2)
    expect(clippedAmong(graph, [second, over, base, inner])).toEqual({
      bases: [base, inner],
      over: new Map([
        [base, [second]],
        [inner, [over]]
      ]),
      clipped: new Set([second, over])
    })
    expect(clippedAmong(graph, [base, second, first])?.over.get(base)).toEqual([first, second])
  })

  test('are none when the base isn’t picked too', () => {
    const { graph, page, row } = scene()
    const below = graph.createNode('RECTANGLE', page).id
    const [base, first, second] = row(page, 3)
    expect(clippedAmong(graph, [below, first, second])).toBeNull()
    expect(clippedAmong(graph, [below, base])).toBeNull()
    expect(clippedAmong(graph, ['gone'])).toBeNull()
  })
})
