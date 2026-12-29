import { beforeAll, describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile, readFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import { readFixtureArrayBuffer } from '@open-pencil/test-support/paths'

beforeAll(initCodec)

/** A fixture opened as the app opens it, with only the given pages shown. */
async function editorShowing(fixture: string, pages: readonly number[]) {
  const file = new File([readFixtureArrayBuffer(fixture)], fixture)
  const editor = createEditor({ graph: await readFigFile(file, { populate: 'none' }) })
  for (const index of pages) await editor.switchPage(editor.graph.getPages()[index].id)
  return editor
}

/** The layers a file holds, by record, and the graph all its pages open as. */
async function readBack(bytes: Uint8Array) {
  const buffer = new Uint8Array(bytes).buffer
  const ids = parseFigBuffer(buffer).nodeChanges.flatMap(({ guid }) =>
    guid ? [guidToString(guid)] : []
  )
  return { ids: new Set(ids), graph: await parseFigFile(buffer, { populate: 'all' }) }
}

/** In `variable-override-precedence.fig` a text that instances on both pages override. */
const LABEL = '9:1462'

describe('a component edited while a page with its instances is not loaded', () => {
  test.each([
    ['deleted', false],
    ['grouped', true]
  ])('saves with its text %s, and the page opens after it', async (_, kept) => {
    const original = await readBack(
      new Uint8Array(readFixtureArrayBuffer('variable-override-precedence.fig'))
    )
    const editor = await editorShowing('variable-override-precedence.fig', [0])
    editor.select([LABEL])
    if (kept) editor.groupSelected()
    else editor.deleteSelected()

    const { ids, graph } = await readBack(await exportFigFile(editor.graph))
    expect([...original.ids].filter((id) => !ids.has(id))).toEqual(kept ? [] : [LABEL])
    expect(graph.getPages().length).toBe(original.graph.getPages().length)

    const [, second] = editor.graph.getPages()
    await editor.switchPage(second.id)
    expect(editor.graph.getChildren(second.id).length).toBeGreaterThan(0)
    await exportFigFile(editor.graph)
  })
})

test('a file saves without a page deleted while the internal page is not loaded', async () => {
  const editor = await editorShowing('slots.fig', [0, 1, 0])
  const [first, deleted] = editor.graph.getPages()
  editor.deletePage(deleted.id)
  const kept = editor.graph.getChildren(first.id).map(({ name }) => name)
  // The first save reads the internal page; the second finds it read.
  for (const _ of [1, 2]) {
    const { graph } = await readBack(await exportFigFile(editor.graph))
    expect(graph.getPages().map(({ name }) => name)).toEqual([first.name])
    expect(graph.getChildren(graph.getPages()[0].id).map(({ name }) => name)).toEqual(kept)
  }
})
