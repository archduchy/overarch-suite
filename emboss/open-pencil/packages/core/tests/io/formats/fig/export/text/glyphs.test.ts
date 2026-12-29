import { beforeAll, expect, setDefaultTimeout, test } from 'bun:test'

import { loadInterRegular } from '#core-tests/helpers/flatten'

import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { exportFigFile } from '#core/io/formats/fig'
import { limitedShaping } from '#core/io/formats/fig/export/runtime'

setDefaultTimeout(120_000)

beforeAll(async () => {
  await initCodec()
  await loadInterRegular()
})

/** The text records of a file, by their layer's name. */
function textsOf(bytes: Uint8Array) {
  const { nodeChanges } = parseFigBuffer(bytes.slice().buffer as ArrayBuffer)
  return new Map(
    nodeChanges.flatMap((record) => (record.type === 'TEXT' ? [[record.name ?? '', record]] : []))
  )
}

const glyphsIn = (bytes: Uint8Array, name: string) =>
  expectDefined(textsOf(bytes).get(name)).derivedTextData?.glyphs?.length ?? 0

function graphWith(texts: Record<string, string>): SceneGraph {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  for (const [name, text] of Object.entries(texts))
    graph.createNode('TEXT', page, { name, text, width: 400, height: 40 })
  return graph
}

test('a copy only OpenPencil reads has the text and none of its glyphs', async () => {
  const graph = graphWith({ note: 'Hello' })
  expect(glyphsIn(await exportFigFile(graph), 'note')).toBe(5)

  const copy = await exportFigFile(graph, { withoutGlyphs: true })
  expect(glyphsIn(copy, 'note')).toBe(0)
  const read = await parseFigFile(copy.slice().buffer as ArrayBuffer)
  expect([...read.nodes.values()].find((node) => node.name === 'note')?.text).toBe('Hello')
})

test('a file with more text than one save may shape has all of it, some without glyphs', async () => {
  const long = 'word '.repeat(50_000)
  const bytes = await exportFigFile(graphWith({ long, short: 'Hello' }))
  expect(textsOf(bytes).get('long')?.textData?.characters).toBe(long)
  expect(glyphsIn(bytes, 'long')).toBe(0)
  expect(glyphsIn(bytes, 'short')).toBe(5)
})

test('a write shapes no more characters than it may, and the next one starts over', () => {
  const shaped: string[] = []
  const runtime = {
    shapeText: (node: { text: string }) => {
      shaped.push(node.text)
      return null
    }
  }
  const graph = graphWith({ a: 'aaaa', b: 'bbbb', c: 'cc' })
  const nodes = [...graph.nodes.values()].filter((node) => node.type === 'TEXT')
  for (let write = 0; write < 2; write++) {
    const limited = limitedShaping(runtime, 6)
    for (const node of nodes) limited.shapeText(node)
  }
  expect(shaped).toEqual(['aaaa', 'cc', 'aaaa', 'cc'])
})

test('text edited to one without glyphs loses those its file had for it before', async () => {
  const opened = await exportFigFile(graphWith({ note: 'Hello' }))
  expect(glyphsIn(opened, 'note')).toBe(5)
  const graph = await parseFigFile(opened.slice().buffer as ArrayBuffer)
  const note = expectDefined([...graph.nodes.values()].find((node) => node.name === 'note'))
  // As the reader leaves a text whose saved glyphs it takes none of.
  note.derivedTextGlyphs = []
  graph.updateNode(note.id, { text: 'Goodbye now' })

  const saved = await exportFigFile(graph, { withoutGlyphs: true })
  expect(textsOf(saved).get('note')?.textData?.characters).toBe('Goodbye now')
  expect(glyphsIn(saved, 'note')).toBe(0)
})
