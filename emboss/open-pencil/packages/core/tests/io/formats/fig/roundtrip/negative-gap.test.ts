import { beforeAll, expect, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { computeAllLayouts } from '@open-pencil/core/layout'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'

beforeAll(async () => {
  await initCodec()
})

test('a .fig archive keeps a negative gap, and the layers overlap by it once reopened', async () => {
  const graph = new SceneGraph()
  const row = graph.createNode('FRAME', graph.getPages()[0].id, {
    name: 'row',
    layoutMode: 'HORIZONTAL',
    itemSpacing: -10
  })
  for (const name of ['a', 'b'])
    graph.createNode('RECTANGLE', row.id, { name, width: 40, height: 20 })
  computeAllLayouts(graph)

  const reopened = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  computeAllLayouts(reopened)
  const frame = [...reopened.getAllNodes()].find((node) => node.name === 'row')
  if (!frame) throw new Error('Expected the row')
  expect(frame.itemSpacing).toBe(-10)
  expect(reopened.getChildren(frame.id).map((node) => node.x)).toEqual([0, 30])
})
