import { beforeAll, expect, setDefaultTimeout, test } from 'bun:test'

import { open } from '#core-tests/helpers/fig/archive'
import { layerNamed, recordsOf } from '#core-tests/helpers/fig/patch'

import { createEditor } from '@open-pencil/core'
import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'

setDefaultTimeout(60_000)
beforeAll(async () => {
  await initCodec()
})

// Values a 32-bit float holds exactly, as the file stores them.
const POINTS = [
  { segmentId: 0, position: 0.25, ascent: 0.5, descent: 0.125 },
  { segmentId: 2, position: 1, ascent: 2, descent: 0 },
  // Points on no segment of the path are kept for the app that wrote them.
  { segmentId: 9, position: 0, ascent: 0.5, descent: 0.5 }
]

test('width points are written to a .fig file, on the same segments, and read back', async () => {
  const editor = createEditor()
  const page = editor.state.currentPageId
  const network = parseSVGPath('M0 0 L100 0 C100 50 50 100 0 100 L0 50', 'NONZERO')
  editor.graph.createNode('VECTOR', page, {
    name: 'Path',
    width: 100,
    height: 100,
    vectorNetwork: network,
    variableWidthPoints: POINTS
  })
  const line = editor.graph.createNode('LINE', page, { name: 'Line', width: 100, height: 0 })
  editor.graph.updateNode(line.id, { variableWidthPoints: POINTS.slice(0, 1) })
  editor.graph.createNode('VECTOR', page, { name: 'Plain', vectorNetwork: network })

  const saved = await exportFigFile(editor.graph)
  const records = [...recordsOf(saved).values()]
  const record = (name: string) => records.find((change) => change.name === name)
  expect(record('Path')?.variableWidthPoints).toEqual(POINTS)
  expect(record('Plain')?.variableWidthPoints).toBeUndefined()

  const reopened = await open(saved)
  expect(layerNamed(reopened, 'Path').variableWidthPoints).toEqual(POINTS)
  expect(
    layerNamed(reopened, 'Path').vectorNetwork?.segments.map(({ start, end }) => [start, end])
  ).toEqual(network.segments.map(({ start, end }) => [start, end]))
  expect(layerNamed(reopened, 'Line').variableWidthPoints).toEqual(POINTS.slice(0, 1))
  expect(layerNamed(reopened, 'Plain').variableWidthPoints).toEqual([])
  editor.dispose()
})
