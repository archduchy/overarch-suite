import { describe, expect, test } from 'bun:test'

import { SceneGraph, type Effect, type SceneNode } from '@open-pencil/scene-graph'

import { convertScreen } from '#core/io/formats/roblox'

import { solid } from './awkward'
import { lookDifference } from './compare'

const SAND = solid({ r: 0.95, g: 0.85, b: 0.6, a: 1 })
const NAVY = solid({ r: 0.1, g: 0.15, b: 0.4, a: 1 })

/** The shadow the Effects panel adds, which leaves out whether it shows behind the layer. */
const ADDED_SHADOW: Effect = {
  type: 'DROP_SHADOW',
  color: { r: 0, g: 0, b: 0, a: 0.25 },
  offset: { x: 0, y: 4 },
  radius: 4,
  spread: 0,
  visible: true
}

function screenWith(type: 'RECTANGLE' | 'FRAME', fields: Partial<SceneNode>) {
  const graph = new SceneGraph()
  const frame = graph.createNode('FRAME', graph.getPages()[0].id, {
    name: 'Menu',
    width: 200,
    height: 200,
    fills: [SAND]
  })
  const layer = graph.createNode(type, frame.id, { name: 'Card', x: 20, y: 30, ...fields })
  return { graph, frame, layer }
}

describe('the shadow behind a see-through card', () => {
  test.each([
    ['as the panel adds it', undefined, true],
    ['when it is asked for', true, true],
    ['cut out when it is not', false, false]
  ])('shows %s', async (_, showShadowBehindNode, shown) => {
    const { graph, frame } = screenWith('RECTANGLE', {
      width: 120,
      height: 80,
      fills: [solid({ r: 1, g: 1, b: 1, a: 1 }, 0.4)],
      effects: [{ ...ADDED_SHADOW, showShadowBehindNode }]
    })
    const { root } = await convertScreen(graph, frame.id)
    const cast = root.children[0].modifiers.find(({ className }) => className === 'UIShadow')
    expect(cast?.properties.ShowBehindParent).toEqual({ type: 'bool', value: shown })
    expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
  })
})

describe('a corner rounder than half the shorter side', () => {
  const corners = (topLeftRadius: number, topRightRadius: number) => ({
    independentCorners: true,
    topLeftRadius,
    topRightRadius,
    bottomRightRadius: 0,
    bottomLeftRadius: 0
  })
  test.each([
    ['a leaf', { width: 100, height: 100, ...corners(100, 0) }],
    ['a tab', { width: 160, height: 40, ...corners(40, 40) }]
  ])('is a picture on %s, as Roblox has none', async (_, fields) => {
    for (const type of ['RECTANGLE', 'FRAME'] as const) {
      const { graph, frame, layer } = screenWith(type, { fills: [NAVY], ...fields })
      if (type === 'FRAME')
        graph.createNode('RECTANGLE', layer.id, {
          name: 'Mark',
          x: 45,
          y: 20,
          width: 10,
          height: 10,
          fills: [SAND]
        })
      const { root, pictures } = await convertScreen(graph, frame.id)
      expect(root.children[0].className).toBe('ImageLabel')
      expect(pictures.map(({ name }) => name)).toEqual(['Card'])
      expect(root.children[0].children).toHaveLength(type === 'FRAME' ? 1 : 0)
      expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
    }
  })

  test('stays a Roblox corner up to that half, as on a pill', async () => {
    const { graph, frame } = screenWith('RECTANGLE', {
      width: 120,
      height: 33,
      fills: [NAVY],
      cornerRadius: 9999
    })
    const { root, pictures } = await convertScreen(graph, frame.id)
    expect(root.children[0].className).toBe('Frame')
    expect(pictures).toEqual([])
    expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
  })
})
