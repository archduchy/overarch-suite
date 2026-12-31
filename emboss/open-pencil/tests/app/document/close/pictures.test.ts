import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'

import { createEditor, type Editor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import type { JournalRoot } from '@open-pencil/core/pixels'
import { encodePNG, TileGrid } from '@open-pencil/pixels'
import { expectDefined } from '@open-pencil/test-support/assert'

import { confirmAllDocuments } from '@/app/document/close/all'
import type { CloseChoice } from '@/app/document/close/controller'
import { finishLastSaves, releaseSavedPictures } from '@/app/document/close/exit'
import { createDocumentChanges } from '@/app/document/io/changes'
import { createMemoryRecoveryStore } from '@/app/document/recovery/memory'
import { createPaintedRecovery } from '@/app/document/recovery/painting'
import type { RecoveryStore } from '@/app/document/recovery/types'
import { createWindowCloser } from '@/app/shell/own-window/close'

import { later, settle } from '#tests/helpers/async'
import { deferredRemoveStore } from '#tests/helpers/recovery/controller'
import { memoryJournals } from '#tests/helpers/recovery/journals'

let copies: RecoveryStore
let journals: JournalRoot
let stop: () => void = () => undefined

beforeEach(() => {
  copies = createMemoryRecoveryStore()
  journals = memoryJournals()
})
afterEach(() => stop())

const photoOf = (editor: Editor) =>
  expectDefined(
    [...editor.graph.getAllNodes()].find(({ name }) => name === 'Photo'),
    'Photo'
  )

/** A document saved to a file, with its picture open and the copy that belongs to that. */
async function openDocument() {
  const editor = createEditor()
  const imageHash = editor.storeImage(new Uint8Array(encodePNG(new TileGrid(100, 100))))
  const color = { r: 0, g: 0, b: 0, a: 1 }
  editor.graph.createNode('RECTANGLE', editor.graph.getPages()[0].id, {
    name: 'Photo',
    width: 100,
    height: 100,
    fills: [{ type: 'IMAGE', imageHash, imageScaleMode: 'FILL', opacity: 1, visible: true, color }]
  })
  const changes = createDocumentChanges(editor)
  changes.markSaved()
  const recovery = createPaintedRecovery(editor, changes, {
    state: { documentName: 'Beach' },
    buildFigFile: () => exportFigFile(editor.graph),
    autosaves: () => false,
    store: copies,
    journals
  })
  stop = () => {
    recovery.disposeRecovery()
    void editor.pictures.dispose()
  }
  const { pictures } = editor
  const disk = { fails: false }
  const document = {
    state: { roomKeepsEdits: false, documentName: 'Beach' },
    pictures,
    hasUnsavedChanges: recovery.hasUnsavedChanges,
    persistRecoveryNow: recovery.persistNow,
    discardRecovery: recovery.discardRecovery,
    async saveFigFile() {
      if (disk.fails) throw new Error('The disk is full')
      const revision = changes.capture()
      changes.markSaved(revision)
      await recovery.protectSaved(revision)
      return true
    }
  }
  /** Closes the window, whose question gets this answer; gives what the window hears. */
  const close = async (choice?: CloseChoice) => {
    const told: string[] = []
    await createWindowCloser({
      asks: document.hasUnsavedChanges,
      release: () => releaseSavedPictures([document]),
      settle: finishLastSaves,
      confirm: () =>
        confirmAllDocuments(
          () => [document],
          async () => {
            // As the question about one document does, which saves when that is the answer.
            if (choice !== 'save') return expectDefined(choice, 'answer')
            await document.saveFigFile()
            return 'saved'
          }
        ),
      holds: () => true,
      failed: () => undefined,
      tell: ({ ask }) => told.push(ask)
    })()
    await pictures.settled()
    await settle()
    return told
  }
  await pictures.open(photoOf(editor).id)
  await copied()
  return { editor, document, disk, close, id: recovery.getRecoveryId() }
}

/** Resolves once the copy a picture has while it is open is written. */
async function copied(): Promise<void> {
  for (let i = 0; i < 200 && (await copies.list()).length === 0; i++) await later(10)
  expect(await copies.list()).toHaveLength(1)
}

function beginStroke(editor: Editor, y: number) {
  const stroke = expectDefined(editor.pictures.session, 'open picture').beginStroke({
    size: 10,
    hardness: 1,
    flow: 1,
    spacing: 0.1,
    opacity: 1,
    color: [255, 0, 0]
  })
  stroke.add([
    { x: 5, y, pressure: 1 },
    { x: 95, y, pressure: 1 }
  ])
  return stroke
}

/** What the next start finds: how many copies, journals, and strokes at 10 and 30 in the copy. */
async function nextStart(id: string) {
  const found = { copies: (await copies.list()).length, journals: (await journals.ids()).length }
  const copy = await copies.read(id)
  if (!copy) return { ...found, strokes: 0 }
  const next = createEditor({ graph: await parseFigFile(copy.figBytes) })
  next.pictures.keepJournal({ id: () => id, root: journals })
  await next.pictures.recover()
  const { grid } = await next.pictures.open(photoOf(next).id)
  const rgba = grid.toRgba()
  return { ...found, strokes: [10, 30].filter((y) => rgba[(y * 100 + 50) * 4] === 255).length }
}

const NOTHING = { copies: 0, journals: 0, strokes: 0 }

test('a saved document closed with its picture open leaves nothing to recover', async () => {
  const { close, id } = await openDocument()
  expect(await close()).toEqual(['leave'])
  expect(await nextStart(id)).toEqual(NOTHING)
})

test('the same after strokes that were all saved', async () => {
  const { editor, document, close, id } = await openDocument()
  beginStroke(editor, 10).end()
  await document.saveFigFile()
  beginStroke(editor, 30).end()
  await document.saveFigFile()
  expect(await close()).toEqual(['leave'])
  expect(await nextStart(id)).toEqual(NOTHING)
})

test('a finished stroke that is not saved keeps the copy until the question is answered', async () => {
  const { editor, document, close, id } = await openDocument()
  beginStroke(editor, 10).end()
  await document.saveFigFile()
  beginStroke(editor, 30).end()
  expect(await close('cancel')).toEqual(['wait', 'stay'])
  expect(await nextStart(id)).toMatchObject({ copies: 1, strokes: 2 })
  expect(await close('save')).toEqual(['wait', 'leave'])
  expect(await nextStart(id)).toEqual(NOTHING)
})

test('a stroke under way keeps the copy, and it can be finished', async () => {
  const { editor, close, id } = await openDocument()
  const stroke = beginStroke(editor, 10)
  expect(await close('cancel')).toEqual(['wait', 'stay'])
  stroke.end()
  await editor.pictures.settled()
  expect(await nextStart(id)).toMatchObject({ copies: 1, strokes: 1 })
})

test('“Don’t save” leaves nothing to recover', async () => {
  const { editor, close, id } = await openDocument()
  beginStroke(editor, 10).end()
  expect(await close('discard')).toEqual(['wait', 'leave'])
  expect(await nextStart(id)).toEqual(NOTHING)
})

test('a save that failed keeps the window open and the strokes', async () => {
  const { editor, disk, close, id } = await openDocument()
  beginStroke(editor, 10).end()
  disk.fails = true
  expect(await close('save')).toEqual(['wait', 'stay'])
  expect(await nextStart(id)).toMatchObject({ copies: 1, strokes: 1 })
})

test('a crash keeps the strokes, whether or not the last one was saved', async () => {
  const { editor, document, id } = await openDocument()
  beginStroke(editor, 10).end()
  await document.saveFigFile()
  await editor.pictures.settled()
  expect(await nextStart(id)).toMatchObject({ copies: 1, strokes: 1 })
  beginStroke(editor, 30).end()
  await editor.pictures.settled()
  expect(await nextStart(id)).toMatchObject({ copies: 1, strokes: 2 })
})

test('strokes the journal still counts as unsaved keep the copy', async () => {
  const { editor, document, close, id } = await openDocument()
  beginStroke(editor, 10).end()
  editor.undoAction()
  expect([document.hasUnsavedChanges(), editor.pictures.hasUnsaved]).toEqual([false, true])
  expect(await close()).toEqual(['leave'])
  expect(await copies.read(id)).not.toBeNull()
})

test('a copy that is there for another reason stays', async () => {
  const { editor, document, close, id } = await openDocument()
  await editor.pictures.session?.close()
  await document.persistRecoveryNow()
  expect(await copies.list()).toHaveLength(0)
  // An edit had it copied, and was undone later.
  const { id: photo } = photoOf(editor)
  editor.updateNodeWithUndo(photo, { opacity: 0.5 }, 'Opacity')
  await document.persistRecoveryNow()
  await copied()
  editor.undoAction()
  await editor.pictures.open(photoOf(editor).id)
  await settle()
  expect(document.hasUnsavedChanges()).toBe(false)
  expect(await close()).toEqual(['leave'])
  expect(await copies.read(id)).not.toBeNull()
})

test('a copy that does not go in time holds nobody up', async () => {
  const slow = deferredRemoveStore()
  copies = slow.store
  const { close, id } = await openDocument()
  const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
  expect(await close()).toEqual(['leave'])
  expect(warn).toHaveBeenCalledTimes(1)
  warn.mockRestore()
  expect(await copies.read(id)).not.toBeNull()
  slow.release()
})
