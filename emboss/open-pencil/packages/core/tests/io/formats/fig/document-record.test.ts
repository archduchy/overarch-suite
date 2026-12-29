import { beforeAll, expect, test } from 'bun:test'

import { archiveOfRecords } from '#core-tests/helpers/fig/archive'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { figArchiveRecordInfo, parseFigBuffer } from '@open-pencil/fig'
import type { FigPageManifestEntry } from '@open-pencil/kiwi/fig'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import { guid } from '@open-pencil/test-support/fig/guid'

beforeAll(initCodec)

const STRAY = guid(9, 9)
const DOCUMENT = guid(0, 0)

/** Two pages, each with a layer, hanging from `document`. */
const pagesIn = (document: typeof DOCUMENT) =>
  [1, 2].flatMap((page) => [
    {
      guid: guid(page, 0),
      type: 'CANVAS',
      name: `Page ${page}`,
      parentIndex: { guid: document, position: `${page}` }
    },
    {
      guid: guid(page + 10),
      type: 'RECTANGLE',
      name: `Layer ${page}`,
      size: { x: 10, y: 10 },
      parentIndex: { guid: guid(page, 0), position: '!' }
    }
  ])

const files: [string, typeof DOCUMENT, object[]][] = [
  [
    'after another record of its type',
    DOCUMENT,
    [
      { guid: STRAY, type: 'DOCUMENT' },
      { guid: DOCUMENT, type: 'DOCUMENT' }
    ]
  ],
  [
    'saved as another type',
    DOCUMENT,
    [
      { guid: STRAY, type: 'DOCUMENT' },
      { guid: DOCUMENT, type: 'FRAME' }
    ]
  ],
  ['under another GUID', STRAY, [{ guid: STRAY, type: 'DOCUMENT' }]]
]

test.each(files)('reads and writes pages by a document record %s', async (_, document, roots) => {
  const records = [...roots, ...pagesIn(document)] as NodeChange[]
  const documentId = guidToString(document)
  const info = { records, resources: [], slotContent: [], blobs: [], imageHashes: [] }
  expect(figArchiveRecordInfo(info).documentId).toBe(documentId)

  const bytes = archiveOfRecords(records)
  let manifest: FigPageManifestEntry[] = []
  parseFigBuffer(bytes.slice(0), (pages) => {
    manifest = pages
  })
  expect(manifest.map(({ name }) => name)).toEqual(['Page 1', 'Page 2'])

  const graph = await parseFigFile(bytes.slice(0), { populate: 'first-page' })
  graph.updateNode(graph.getPages()[0].id, { name: 'Renamed' })
  graph.addPage('New')
  const saved = await exportFigFile(graph)
  const pages = parseFigBuffer(saved.slice().buffer).nodeChanges.filter(
    (record) => record.type === 'CANVAS' && !record.internalOnly
  )
  expect(new Set(pages.map(({ name }) => name))).toEqual(new Set(['New', 'Page 2', 'Renamed']))
  for (const page of pages) expect(page.parentIndex?.guid).toEqual(document)
})
