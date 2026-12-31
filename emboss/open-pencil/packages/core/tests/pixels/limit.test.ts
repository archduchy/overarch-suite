import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { delay } from 'es-toolkit'

import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'
import { pictureStoreOf } from '#core/pixels/images'
import { PictureLimit } from '#core/pixels/limit'

import {
  closeEditors,
  drawStroke,
  imageFill,
  pictureDocument,
  rgbaOf,
  savedAndReopened,
  shownHash
} from './helpers'
import { diskJournals } from './journal-root'

afterAll(closeEditors)

const KB = 1024
let folder = ''
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'painting-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const line = (editor: Editor, i: number) =>
  drawStroke(editor, [
    [10, 10 + i * 12],
    [290, 10 + i * 12]
  ])

/** Bytes the document's journal takes on disk. */
function journalSize(): number {
  const files = join(folder, 'document')
  return readdirSync(files).reduce((sum, name) => sum + statSync(join(files, name)).size, 0)
}

/** Waits for writes that follow one another, as making room does. */
async function settledLong(editor: Editor): Promise<void> {
  // oxlint-disable-next-line no-await-in-loop -- each may bring on the next
  for (let i = 0; i < 30; i++) await editor.pictures.settled().then(() => delay(1))
}

/** A picture painted with 14 strokes and one design step in the middle, with little memory. */
async function painted(withJournal: boolean, memory = 3000 * KB) {
  const made = pictureDocument()
  const { editor, node } = made
  const notices: string[] = []
  editor.pictures.onNotice((message) => notices.push(message))
  editor.pictures.setLimits({ memory })
  if (withJournal) editor.pictures.keepJournal({ id: () => 'document', root: diskJournals(folder) })
  const session = await editor.pictures.open(node.id)
  const states = [rgbaOf(session.grid)]
  for (let i = 0; i < 14; i++) {
    line(editor, i)
    states.push(rgbaOf(session.grid))
    if (i === 6) editor.updateNodeWithUndo(node.id, { x: 500 }, 'Move')
    // oxlint-disable-next-line no-await-in-loop -- each stroke is kept before the next, as by hand
    await editor.pictures.settled()
  }
  return { ...made, session, states, notices }
}

/** Undoes a step and waits for pixels that memory had let go of. */
async function pixelsAfter(editor: Editor, step: () => void, id: string): Promise<Uint8Array> {
  step()
  return rgbaOf((await editor.pictures.open(id)).grid)
}

describe('the limit on what painting keeps', () => {
  test('with a journal, every step can be undone and redone with its own pixels', async () => {
    const { editor, node, states, notices } = await painted(true)
    expect(notices).toEqual([])
    const seen: Uint8Array[] = []
    while (editor.undo.canUndo) seen.push(await pixelsAfter(editor, editor.undoAction, node.id))
    // 14 strokes and the move, which changes no pixels.
    expect(seen).toHaveLength(15)
    const back = states.slice(0, -1).toReversed()
    expect(seen).toEqual([...back.slice(0, 7), back[6], ...back.slice(7)])
    expect(editor.graph.getNode(node.id)?.x).toBe(0)
    while (editor.undo.canRedo) await pixelsAfter(editor, editor.redoAction, node.id)
    expect(rgbaOf((await editor.pictures.open(node.id)).grid)).toEqual(states[14])
    expect(editor.graph.getNode(node.id)?.x).toBe(500)
  })

  test('without a journal the oldest strokes go, once told, and the design step stays', async () => {
    const { editor, node, states, notices, original } = await painted(false)
    expect(notices.length).toBeGreaterThan(0)
    expect(notices[0]).toContain('oldest painting steps')
    let steps = 0
    let last = new Uint8Array()
    while (editor.undo.canUndo) {
      const pixels = new Uint8Array(await pixelsAfter(editor, editor.undoAction, node.id))
      expect(states.some((state) => Buffer.compare(state, pixels) === 0)).toBe(true)
      last = pixels
      steps++
    }
    expect(steps).toBeLessThan(15)
    expect(steps).toBeGreaterThanOrEqual(4)
    // Undone as far as it goes, the layer is where it was before the move.
    expect(editor.graph.getNode(node.id)?.x).toBe(0)
    expect(last).not.toEqual(rgbaOf(original))
    while (editor.undo.canRedo) await pixelsAfter(editor, editor.redoAction, node.id)
    expect(rgbaOf((await editor.pictures.open(node.id)).grid)).toEqual(states[14])
  })

  test('a document saved while its state is only in the journal is whole', async () => {
    const { editor, node, states } = await painted(true)
    for (let i = 0; i < 15; i++) editor.undoAction()
    editor.redoAction()
    const { graph } = await savedAndReopened(editor)
    const [first] = graph.getPages()[0].childIds
    const { decodePicture } = await import('#core/pixels/decode')
    const name = graph.getNode(first)?.fills[0].imageHash ?? ''
    const bytes = graph.images.get(name)
    const pixels = await decodePicture(expectDefined(bytes, 'saved picture'), null)
    expect(rgbaOf(expectDefined(pixels, 'pixels'))).toEqual(states[1])
    expect(shownHash(editor, node.id)).toStartWith('px-')
  })

  test('a full journal first leaves out what nothing goes back to, before any step goes', async () => {
    const { editor, node } = pictureDocument()
    const notices: string[] = []
    editor.pictures.onNotice((message) => notices.push(message))
    editor.pictures.keepJournal({ id: () => 'document', root: diskJournals(folder) })
    await editor.pictures.open(node.id)
    for (let i = 0; i < 12; i++) line(editor, i)
    // The six undone strokes are gone for good with the next one, but still in the file.
    for (let i = 0; i < 6; i++) editor.undoAction()
    line(editor, 20)
    await editor.pictures.settled()
    const full = journalSize()
    const steps = editor.undo.stacks.undo.length
    editor.pictures.setLimits({ journal: full + 1000 })
    line(editor, 21)
    await settledLong(editor)
    expect(journalSize()).toBeLessThan(full * 0.8)
    expect(editor.undo.stacks.undo).toHaveLength(steps + 1)
    expect(notices).toEqual([])
  })

  test('a journal that is full of steps lets the oldest go, says so once, and has the rest', async () => {
    const { editor, node, notices, states } = await painted(true, 1e9)
    const full = journalSize()
    editor.pictures.setLimits({ journal: full * 0.7 })
    line(editor, 20)
    await settledLong(editor)
    expect(journalSize()).toBeLessThan(full * 0.7)
    expect(notices).toHaveLength(1)
    const steps = editor.undo.stacks.undo.length
    expect(steps).toBeGreaterThan(4)
    expect(steps).toBeLessThan(16)
    editor.undoAction()
    expect(rgbaOf((await editor.pictures.open(node.id)).grid)).toEqual(states[14])
  })

  test('a picture being made is not one nothing names, however little room there is', async () => {
    const { editor, node } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    const store = expectDefined(pictureStoreOf(editor.graph), 'picture store')
    const used = () => new Set([...editor.graph.getAllNodes()].flatMap(layerMediaHashes))
    const nothing = () => undefined
    const limit = new PictureLimit(
      editor.graph,
      editor.undo,
      store,
      () => [],
      used,
      nothing,
      nothing
    )
    const add = store.add.bind(store)
    const made: string[] = []
    // What nothing names goes as soon as there is a new picture, which no layer shows yet.
    const adds = spyOn(store, 'add').mockImplementation((...args) => {
      const state = add(...args)
      made.push(state.name)
      queueMicrotask(() => limit.collect())
      return state
    })
    await session.recipes.addMask('all')
    adds.mockRestore()
    expect(made.length).toBeGreaterThan(0)
    expect(made.filter((name) => !store.get(name))).toEqual([])
    expect((await savedAndReopened(editor)).graph.images.size).toBeGreaterThanOrEqual(3)

    // Once it is on its layer, only what names it keeps it.
    const left = store.add(session.grid.clone())
    const release = store.reserve([left])
    limit.collect()
    expect(store.get(left.name)).toBe(left)
    release()
    limit.collect()
    expect(store.get(left.name)).toBeUndefined()
  })

  test('pictures made without opening one are held to it too', async () => {
    const { editor, pageId, hash } = pictureDocument(1000, 1000)
    editor.pictures.keepJournal({ id: () => 'document', root: diskJournals(folder) })
    editor.pictures.setLimits({ memory: 6000 * KB })
    const ids: string[] = []
    for (let i = 0; i < 6; i++) {
      // oxlint-disable no-await-in-loop -- one after the other, as a tool makes them
      const { id } = editor.graph.createNode('RECTANGLE', pageId, {
        width: 1000,
        height: 1000,
        x: i * 100,
        fills: [imageFill(hash)]
      })
      ids.push(await editor.pictures.turnInto([id]))
      editor.select(ids.slice(-1))
      editor.deleteSelected()
      // oxlint-enable no-await-in-loop
    }
    await settledLong(editor)
    const store = expectDefined(pictureStoreOf(editor.graph), 'picture store')
    expect(store.states.size).toBeGreaterThanOrEqual(6)
    expect(store.bytes).toBeLessThanOrEqual(6000 * KB)
    // Undo shows one of them again, and its pixels come back.
    editor.undoAction()
    const session = await editor.pictures.open(ids[5])
    expect(session.grid.width).toBeGreaterThan(0)
    expect(rgbaOf(session.grid).some((value) => value > 0)).toBe(true)
  })
})
