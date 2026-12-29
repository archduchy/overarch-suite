import { beforeAll, expect, test } from 'bun:test'

import { parseFigBuffer } from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'

import { exportFigFile, parseFigFile } from '#core/io/formats/fig'

beforeAll(async () => {
  await initCodec()
})

test('a slice keeps its type, box, and export settings through a .fig file', async () => {
  const graph = new SceneGraph()
  const frame = graph.createNode('FRAME', graph.getPages()[0].id, { width: 200, height: 200 })
  const props = {
    name: 'Slice 1',
    x: 12,
    y: 34,
    width: 56,
    height: 78,
    exportSettings: [{ scale: 2, format: 'png' as const, contentsOnly: false }]
  }
  graph.createNode('SLICE', frame.id, props)

  const bytes = await exportFigFile(graph)
  const written = parseFigBuffer(new Uint8Array(bytes).buffer).nodeChanges
  expect(written.find((change) => change.name === 'Slice 1')?.type).toBe('SLICE')

  const reread = await parseFigFile(new Uint8Array(bytes).buffer)
  const slice = [...reread.getAllNodes()].find((node) => node.name === 'Slice 1')
  expect(slice).toMatchObject({ type: 'SLICE', fills: [], strokes: [], ...props })
  expect(reread.getNode(slice?.parentId ?? '')?.type).toBe('FRAME')
})
