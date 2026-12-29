import { expect, test } from 'bun:test'

import { archiveOfRecords, open } from '#core-tests/helpers/fig/archive'

import { exportFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { guid } from '@open-pencil/test-support/fig/guid'

import { readerDiagnostics } from '#core/kiwi/fig/session/document-state'

await initCodec()

const size = { x: 10, y: 10 }
const at = (parent: number, position: string) => ({ guid: guid(parent), position })

/** What a hostile guest or an older version left in a file, each record wrong in its own way. */
function damaged(): NodeChange[] {
  const key = guid(30)
  return [
    { guid: guid(0), type: 'DOCUMENT', name: 'Document' },
    { guid: guid(1), type: 'CANVAS', name: 'Page', parentIndex: at(0, '!') },
    { guid: guid(2), type: 'DOCUMENT', name: 'Frame', size, parentIndex: at(1, '!') },
    { guid: guid(3), type: 'VARIABLE', name: 'Inside', size, parentIndex: at(2, '!') },
    { guid: guid(4), type: 'FRAME', name: 'Card', size, parentIndex: at(1, '"') },
    { guid: guid(5), type: 'FRAME', name: 'A', size, overrideKey: key, parentIndex: at(4, '!') },
    { guid: guid(6), type: 'FRAME', name: 'B', size, overrideKey: key, parentIndex: at(4, '"') },
    {
      guid: guid(7),
      type: 'INSTANCE',
      name: 'Copy',
      size,
      parentIndex: at(1, '#'),
      symbolData: {
        symbolID: guid(4),
        symbolOverrides: [{ guidPath: { guids: [key] }, overriddenSymbolID: guid(4) }]
      } as NodeChange['symbolData']
    },
    {
      guid: guid(8),
      type: 'CANVAS',
      name: 'Internal',
      internalOnly: true,
      parentIndex: at(0, '~')
    },
    { guid: guid(9), type: 'VARIABLE_SET', name: 'No modes', parentIndex: at(8, '!') }
  ]
}

function layers(graph: SceneGraph): string[] {
  const below = (id: string, path: string): string[] =>
    graph
      .getChildren(id)
      .flatMap((node) => [`${path}/${node.name}`, ...below(node.id, `${path}/${node.name}`)])
  return graph.getPages().flatMap((page) => below(page.id, page.name))
}

test('a file with damaged records opens with every layer, reports them, and saves whole', async () => {
  const whole = ['Page/Frame', 'Page/Frame/Inside', 'Page/Card', 'Page/Card/A', 'Page/Card/B']
  const expected = [...whole, 'Page/Copy', 'Page/Copy/A', 'Page/Copy/B']

  const graph = await open(new Uint8Array(archiveOfRecords(damaged())))
  expect(layers(graph)).toEqual(expected)
  const kinds = readerDiagnostics(graph).map(({ kind }) => kind)
  expect(new Set(kinds)).toEqual(new Set(['assignment', 'resource']))

  const frame = graph.getChildren(graph.getPages()[0].id)[0]
  graph.updateNode(frame.id, { opacity: 0.5 })
  const saved = await open(await exportFigFile(graph))
  populateAllFigPages(saved)
  expect(layers(saved)).toEqual(expected)
})
