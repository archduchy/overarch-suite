import { expect, test } from 'bun:test'

import { clipFill, clippedFields, clippedScene } from '#core-tests/helpers/clipped'

import { SceneGraph } from '@open-pencil/scene-graph'

import { convertScreen, type RobloxObject } from '#core/io/formats/roblox'

import { lookDifference } from './compare'

const everything = (object: RobloxObject): RobloxObject[] => [
  object,
  ...object.children.flatMap(everything)
]

test.each([
  ['a plain layer', {}],
  ['a round one', { cornerRadius: 30 }],
  ['a see-through one', { opacity: 0.5 }],
  ['a turned one', { rotation: 30 }],
  ['a hidden one', { visible: false }]
])('a layer clipped to %s shows only on it', async (_, base) => {
  const graph = new SceneGraph()
  const { frame } = clippedScene(graph, base)
  expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
})

test('the layers and what is clipped to them are one picture, and the rest stays objects', async () => {
  const graph = new SceneGraph()
  const { frame } = clippedScene(graph)
  const { root, pictures } = await convertScreen(graph, frame.id, { scale: 1 })
  expect(pictures.map(({ width, height }) => [width, height])).toEqual([[80, 60]])
  const [card, run, beside, ...more] = everything(root)
  expect(more).toEqual([])
  expect([card.className, run.className, beside.className]).toEqual([
    'Frame',
    'ImageLabel',
    'Frame'
  ])
  expect(run.box).toMatchObject({ x: 40, y: 30, width: 80, height: 60 })
})

test('a layer that mixes with what is behind it does so with what is clipped to it', async () => {
  const graph = new SceneGraph()
  const { frame } = clippedScene(graph, { blendMode: 'MULTIPLY' })
  graph.updateNode(frame.id, { fills: [clipFill(1, 0.5, 0.5)] })
  expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
})

test('the picture behind the rest holds clipped layers as they look', async () => {
  const graph = new SceneGraph()
  const { frame } = clippedScene(graph)
  // Under the clipped layer's box, where nothing of it shows.
  const text = graph.createNode('TEXT', frame.id, { name: 'Play', text: 'Play', x: 130, y: 40 })
  graph.updateNode(frame.id, {
    clipsContent: true,
    childIds: [text.id, ...frame.childIds.filter((id) => id !== text.id)]
  })
  const { root } = await convertScreen(graph, frame.id, { background: 'one' })
  expect(everything(root).map(({ className }) => className)).toEqual(['ImageLabel', 'TextLabel'])
  expect(await lookDifference(graph, frame.id, 'one')).toBeLessThan(0.05)
})

test('layers clipped inside a see-through group fade with it', async () => {
  const graph = new SceneGraph()
  const { frame, below, clipped } = clippedScene(graph)
  const group = graph.createNode('FRAME', frame.id, {
    width: 200,
    height: 120,
    fills: [],
    opacity: 0.5
  })
  graph.reparentNode(below.id, group.id)
  graph.reparentNode(clipped.id, group.id)
  graph.updateNode(clipped.id, clippedFields())
  expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
})
