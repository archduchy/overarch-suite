import { expect, test } from 'bun:test'

import { getTool, refused } from '#core-tests/helpers/tools'
import { setupInk } from '#core-tests/tools/ink/helpers'

import { parseColor } from '@open-pencil/scene-graph/color'

test('one shade follows the color of each piece it lies on', async () => {
  const { graph, figma, pageId, colorsAt } = setupInk()
  const run = (name: string, args: Record<string, unknown>) => getTool(name).execute(figma, args)
  const piece = graph.createCollection('Piece')
  const blue = 'blue'
  graph.addMode(piece.id, blue, 'Blue')
  await run('create_variable', {
    name: 'piece',
    type: 'COLOR',
    collection_id: piece.id,
    value: '#C0392B'
  })
  await run('set_variable', { id: 'piece', mode: 'Blue', value: '#2B6CC0' })
  await run('create_variable', {
    name: 'shadow',
    type: 'COLOR',
    collection_id: piece.id,
    formula: 'darken({piece}, 40)'
  })
  const page = graph.createNode('FRAME', pageId, { width: 200, height: 100 })
  const pieces = [0, 100].map((x) =>
    graph.createNode('FRAME', page.id, {
      x,
      width: 100,
      height: 100,
      variableModes: x > 0 ? { [piece.id]: blue } : {}
    })
  )
  for (const { id } of pieces) {
    const { id: shade } = graph.createNode('RECTANGLE', id, {
      width: 100,
      height: 100,
      fills: [{ type: 'SOLID', color: parseColor('#000000'), opacity: 1, visible: true }]
    })
    await run('bind_variable', { node_id: shade, field: 'fills/0/color', variable_id: 'shadow' })
  }
  const places: [number, number][] = [
    [50, 50],
    [150, 50]
  ]
  const [red, dark] = await colorsAt([page.id], places)
  expect(red).toBe('#5F1710')
  expect(dark).not.toBe(red)
  await run('set_variable', { id: 'piece', mode: 'Blue', value: '#C0392B' })
  expect(await colorsAt([page.id], places)).toEqual([red, red])
})

test('a formula that cannot be read makes no variable', async () => {
  const { graph, figma } = setupInk()
  const { id } = graph.createCollection('Piece')
  const answer = await refused(() =>
    getTool('create_variable').execute(figma, {
      name: 'shadow',
      type: 'COLOR',
      collection_id: id,
      formula: 'darken({nobody}, 40)'
    })
  )
  expect(answer).toEqual({ error: 'No variable named nobody' })
  expect(graph.variables.size).toBe(0)
})
