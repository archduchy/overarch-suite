import { expect, test } from 'bun:test'

import { clipFill, clippedFields, clippedScene } from '#core-tests/helpers/clipped'
import {
  allLayers,
  expectDrawnAlike,
  float,
  lottieOf,
  mismatch,
  track
} from '#core-tests/helpers/lottie'

import { SceneGraph, type Effect } from '@open-pencil/scene-graph'

const SHADOW: Effect = {
  type: 'DROP_SHADOW',
  color: { r: 0, g: 0, b: 0, a: 0.5 },
  offset: { x: 0, y: 12 },
  radius: 0,
  spread: 0,
  visible: true
}
const TIMELINE = { duration: 1, autoplay: true, loop: false, muted: false }

function scene(base: Parameters<typeof clippedScene>[1] = {}) {
  const graph = new SceneGraph()
  const made = clippedScene(graph, base)
  graph.updateNode(made.frame.id, { timeline: TIMELINE })
  return { graph, ...made }
}

test.each([
  ['a plain layer', {}],
  ['a round one', { cornerRadius: 30 }],
  ['a see-through one', { opacity: 0.5 }],
  ['one with a shadow', { effects: [SHADOW] }],
  ['a hidden one', { visible: false }]
])('a layer clipped to %s plays inside it', async (_, base) => {
  const { graph, frame } = scene(base)
  expectDrawnAlike(await mismatch(graph, frame.id, [0]))
})

test('clipped layers move inside a layer that moves and fades', async () => {
  const { graph, frame, below, clipped } = scene()
  graph.updateNode(below.id, {
    keyframeTracks: {
      'motion/translationX': track(float(0), float(40)),
      opacity: track(float(1), float(0.3))
    }
  })
  graph.updateNode(clipped.id, {
    keyframeTracks: { 'motion/translationX': track(float(0), float(-60)) }
  })
  graph.createNode(
    'ELLIPSE',
    frame.id,
    clippedFields({ x: 30, y: 20, width: 40, height: 40, fills: [clipFill(1, 1, 0)] })
  )
  // Its place in the order is what it is clipped by, so it goes right above the others.
  graph.updateNode(frame.id, {
    childIds: [
      below.id,
      clipped.id,
      ...frame.childIds.filter((id) => ![below.id, clipped.id].includes(id)).toReversed()
    ]
  })
  expectDrawnAlike(await mismatch(graph, frame.id, [0, 0.25, 0.5, 1]))
})

test('clipped layers stay layers that can be edited', async () => {
  const { graph, frame } = scene()
  const { animation, warnings } = await lottieOf(graph, frame.id)
  const shapes = allLayers(animation).filter((layer) => layer.ty === 4)
  expect(shapes.map(({ nm }) => nm)).toEqual(['Beside', 'Base', 'Clipped', 'Base', 'Card'])
  expect(warnings).toEqual([])
})
