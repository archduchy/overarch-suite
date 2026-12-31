import { afterEach, expect, test } from 'bun:test'

import { createEditor, type Editor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { pictureStoreOf } from '@open-pencil/core/pixels'
import { encodePNG, TileGrid } from '@open-pencil/pixels'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createDocumentChanges } from '@/app/document/io/changes'
import { createMemoryRecoveryStore } from '@/app/document/recovery/memory'
import { createPaintedRecovery } from '@/app/document/recovery/painting'

import { settle } from '#tests/helpers/async'
import { memoryJournals } from '#tests/helpers/recovery/journals'

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})

const paint = (editor: Editor, y: number) => {
  const stroke = expectDefined(editor.pictures.session, 'open picture').beginStroke({
    size: 10,
    hardness: 1,
    flow: 1,
    spacing: 0.1,
    opacity: 1,
    color: [255, 0, 0]
  })
  stroke.add([{ x: 5, y, pressure: 1 }])
  stroke.add([{ x: 95, y, pressure: 1 }])
  stroke.end()
}

function editorWithPhoto(): Editor {
  const editor = createEditor()
  const imageHash = editor.storeImage(new Uint8Array(encodePNG(new TileGrid(100, 100))))
  editor.graph.createNode('RECTANGLE', editor.graph.getPages()[0].id, {
    name: 'Photo',
    width: 100,
    height: 100,
    fills: [
      {
        type: 'IMAGE',
        imageHash,
        imageScaleMode: 'FILL',
        opacity: 1,
        visible: true,
        color: { r: 0, g: 0, b: 0, a: 1 }
      }
    ]
  })
  return editor
}

const photoOf = (editor: Editor) =>
  expectDefined(
    [...editor.graph.getAllNodes()].find(({ name }) => name === 'Photo'),
    'Photo'
  )

/** How many of the strokes at 10, 30, 50 … the layer's picture has. */
async function strokesIn(editor: Editor): Promise<number> {
  const { grid } = await editor.pictures.open(photoOf(editor).id)
  const rgba = grid.toRgba()
  return [10, 30, 50, 70, 90].filter((y) => rgba[(y * 100 + 50) * 4] === 255).length
}

test.each([true, false])(
  'a crash after saves and more strokes loses none, autosave %p',
  async (autosaves) => {
    const journals = memoryJournals()
    const copies = createMemoryRecoveryStore()
    const editor = editorWithPhoto()
    const changes = createDocumentChanges(editor)
    changes.markSaved()
    const recovery = createPaintedRecovery(editor, changes, {
      state: { documentName: 'Untitled' },
      buildFigFile: () => exportFigFile(editor.graph),
      autosaves: () => autosaves,
      store: copies,
      journals
    })
    stops.push(recovery.disposeRecovery, () => void editor.pictures.dispose())
    const save = async () => {
      const revision = changes.capture()
      changes.markSaved(revision)
      await recovery.protectSaved(changes.revision())
    }

    /** What a new start of the app finds, while the old one ended without a word. */
    const afterCrash = async () => {
      await editor.pictures.settled()
      await settle()
      const copy = expectDefined(await copies.read(recovery.getRecoveryId()), 'copy')
      const next = createEditor({ graph: await parseFigFile(copy.figBytes) })
      // Its own journal: the crash is only played here, and the first goes on.
      const { getRecoveryId: id } = recovery
      next.pictures.keepJournal({ id, root: journals })
      const found = await next.pictures.recover()
      return { found, strokes: await strokesIn(next) }
    }

    await editor.pictures.open(photoOf(editor).id)
    paint(editor, 10)
    await save()
    paint(editor, 30)
    await save()
    paint(editor, 50)
    expect(await afterCrash()).toEqual({ found: 1, strokes: 3 })
  }
)

test('the cover of a copy is drawn once the painted picture has its file', async () => {
  const editor = editorWithPhoto()
  const changes = createDocumentChanges(editor)
  changes.markSaved()
  const isReady: boolean[] = []
  const recovery = createPaintedRecovery(editor, changes, {
    state: { documentName: 'Untitled' },
    buildFigFile: () => exportFigFile(editor.graph),
    buildCover: () => {
      const name = expectDefined(photoOf(editor).fills[0].imageHash, 'picture')
      isReady.push(Boolean(pictureStoreOf(editor.graph)?.get(name)?.png))
      return null
    },
    autosaves: () => false,
    store: createMemoryRecoveryStore(),
    journals: memoryJournals()
  })
  stops.push(recovery.disposeRecovery, () => void editor.pictures.dispose())
  await editor.pictures.open(photoOf(editor).id)
  await recovery.keepCopy()
  isReady.length = 0
  paint(editor, 10)
  await editor.pictures.settled()
  await recovery.persistNow()
  paint(editor, 30)
  await editor.pictures.settled()
  await recovery.keepCopy()
  expect(isReady).toEqual([true, true])
})
