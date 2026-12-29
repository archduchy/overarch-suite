import { describe, expect, test } from 'bun:test'

import { SceneGraph, type Effect, type SceneNode } from '@open-pencil/scene-graph'

import { convertScreen } from '#core/io/formats/roblox'

import { solid } from './awkward'
import { lookDifference } from './compare'

const SAND = solid({ r: 0.95, g: 0.85, b: 0.6, a: 1 })
const NAVY = solid({ r: 0.1, g: 0.15, b: 0.4, a: 1 })
const RED = solid({ r: 0.9, g: 0.2, b: 0.2, a: 1 })
const FROST = solid({ r: 1, g: 1, b: 1, a: 1 }, 0.3)

const blur = (radius: number): Effect => ({
  type: 'BACKGROUND_BLUR',
  color: { r: 0, g: 0, b: 0, a: 0 },
  offset: { x: 0, y: 0 },
  radius,
  spread: 0,
  visible: true
})

function screenOf(width: number, height: number) {
  const graph = new SceneGraph()
  const frame = graph.createNode('FRAME', graph.getPages()[0].id, {
    name: 'Poster',
    x: 70,
    y: -30,
    width,
    height,
    fills: [SAND],
    clipsContent: true
  })
  const box = (name: string, fields: Partial<SceneNode>) =>
    graph.createNode('RECTANGLE', frame.id, { name, fills: [NAVY], ...fields })
  return { graph, frame, box }
}

describe('a layer that blends with what is behind it', () => {
  test.each([
    ['a poster', 4200, 4200],
    ['a very tall screen', 1440, 12_000]
  ])(
    'is as sharp as asked for on %s, however much larger the screen is',
    async (_, width, height) => {
      const { graph, frame, box } = screenOf(width, height)
      box('Shade', { x: 600, y: 800, width: 200, height: 100, blendMode: 'MULTIPLY' })
      box('Glass', { x: 100, y: height - 200, width: 100, height: 100, effects: [blur(10)] })
      const { pictures, notes } = await convertScreen(graph, frame.id, { scale: 2 })
      expect(pictures.map((picture) => [picture.name, picture.width, picture.height])).toEqual([
        ['Shade', 400, 200],
        ['Glass', 200, 200]
      ])
      expect(notes.map(({ kind }) => kind)).toEqual(['blend-as-picture'])
    },
    60_000
  )

  test('looks as the canvas draws it, with all its blur takes in from around it', async () => {
    const { graph, frame, box } = screenOf(400, 300)
    for (let stripe = 0; stripe < 10; stripe++)
      box(`Stripe ${stripe}`, { x: stripe * 40, y: 0, width: 17, height: 300, fills: [RED] })
    box('Far below', { x: 95, y: 60, width: 60, height: 90, fills: [FROST], effects: [blur(30)] })
    box('Above it', { x: 130, y: 80, width: 80, height: 50, fills: [FROST], effects: [blur(16)] })
    box('At the edge', {
      x: 340,
      y: 240,
      width: 90,
      height: 90,
      effects: [blur(20)],
      fills: [FROST]
    })
    box('Turned', { x: 250, y: 60, width: 70, height: 40, rotation: 25, blendMode: 'DIFFERENCE' })
    expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
  })
})
