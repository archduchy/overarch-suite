import { beforeAll, expect, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

beforeAll(() => initCodec())

test('keeps the tabs in text, and the style runs after them', async () => {
  const graph = new SceneGraph()
  const text = '\tab\tcd\n\tef'
  const styleRuns = [{ start: 4, length: 2, style: { fontWeight: 700 } }]
  graph.createNode('TEXT', graph.getPages()[0].id, { text, styleRuns, width: 200, height: 40 })

  let read = graph
  for (let trip = 0; trip < 2; trip++) {
    const bytes = await exportFigFile(read)
    read = await parseFigFile(bytes.slice().buffer)
    const node = expectDefined(
      [...read.getAllNodes()].find((candidate) => candidate.type === 'TEXT'),
      'text'
    )
    expect(node.text).toBe(text)
    expect(node.styleRuns).toMatchObject(styleRuns)
  }
})
