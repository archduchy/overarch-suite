import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'

import { convertScreen, NothingShownError } from '#core/io/formats/roblox'

import { solid } from './awkward'
import { lookDifference } from './compare'

const RED = solid({ r: 1, g: 0, b: 0, a: 1 })
const SIZE = { width: 50, height: 50 }

async function whyNot(graph: SceneGraph, { id }: SceneNode) {
  try {
    await convertScreen(graph, id)
  } catch (error) {
    if (error instanceof NothingShownError) return { layer: error.layer, reason: error.reason }
    throw error
  }
  return null
}

function page() {
  const graph = new SceneGraph()
  return { graph, pageId: graph.getPages()[0].id }
}

describe('a layer that shows nothing', () => {
  test('is hidden when its color or all it holds is', async () => {
    const { graph, pageId } = page()
    const uncolored = graph.createNode('RECTANGLE', pageId, {
      ...SIZE,
      name: 'Card',
      fills: [{ ...RED, visible: false }]
    })
    const group = graph.createNode('GROUP', pageId, { ...SIZE, name: 'Stars' })
    graph.createNode('RECTANGLE', group.id, { ...SIZE, visible: false, fills: [RED] })
    expect(await whyNot(graph, uncolored)).toEqual({ layer: 'Card', reason: 'color-hidden' })
    expect(await whyNot(graph, group)).toEqual({ layer: 'Stars', reason: 'layers-hidden' })
  })

  test('is empty without a color or words', async () => {
    const { graph, pageId } = page()
    const bare = graph.createNode('RECTANGLE', pageId, { ...SIZE, name: 'Bare', fills: [] })
    const words = graph.createNode('TEXT', pageId, { ...SIZE, name: 'Words', text: '' })
    expect(await whyNot(graph, bare)).toEqual({ layer: 'Bare', reason: 'empty' })
    expect(await whyNot(graph, words)).toEqual({ layer: 'Words', reason: 'empty' })
  })

  test('is not said of a layer picked while its eye is closed', async () => {
    const { graph, pageId } = page()
    const closed = graph.createNode('RECTANGLE', pageId, { ...SIZE, visible: false, fills: [RED] })
    expect(await whyNot(graph, closed)).toBeNull()
  })

  test('is not said of a group whose layers became one picture', async () => {
    for (const second of ['STAR', 'RECTANGLE'] as const)
      for (const background of ['parts', 'one'] as const) {
        const { graph, pageId } = page()
        const group = graph.createNode('GROUP', pageId, { name: 'Badge', width: 120, height: 50 })
        graph.createNode('STAR', group.id, { ...SIZE, name: 'Left', fills: [RED] })
        graph.createNode(second, group.id, { ...SIZE, name: 'Right', x: 70, fills: [RED] })
        const { root, pictures } = await convertScreen(graph, group.id, { background })
        expect(pictures).toHaveLength(1)
        expect(root.children.map(({ picture }) => picture?.name)).toEqual([pictures[0].name])
        expect(await lookDifference(graph, group.id, background)).toBeLessThan(0.002)
      }
  })

  test('is not said of a group of boxes on a combined background', async () => {
    const { graph, pageId } = page()
    const group = graph.createNode('GROUP', pageId, { name: 'Bars', width: 120, height: 50 })
    graph.createNode('RECTANGLE', group.id, { ...SIZE, name: 'Left', fills: [RED] })
    graph.createNode('RECTANGLE', group.id, { ...SIZE, name: 'Right', x: 70, fills: [RED] })
    const { root, pictures } = await convertScreen(graph, group.id, { background: 'one' })
    expect(root.box).toEqual({ x: 0, y: 0, width: 120, height: 50 })
    expect(pictures.map(({ name }) => name)).toEqual(['Background'])
    expect(await lookDifference(graph, group.id, 'one')).toBeLessThan(0.002)
  })
})
