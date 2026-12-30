import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { delay } from 'es-toolkit'

import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'
import { exportFigFile } from '#core/io/formats/fig/export'
import { parseFigFile } from '#core/io/formats/fig/read'
import { decodePicture } from '#core/pixels/decode'
import { pictureStoreOf } from '#core/pixels/images'

import { closeEditors, drawStroke, imageFill, openEditor, pictureDocument, rgbaOf } from './helpers'
import { diskJournals } from './journal-root'

afterAll(closeEditors)

let folder = ''
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'painting-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

/** A picture painted with 14 strokes, whose older states only the journal still has. */
async function painted() {
  const { editor, node } = pictureDocument(600, 560)
  editor.pictures.keepJournal({ id: () => 'document', root: diskJournals(folder) })
  const session = await editor.pictures.open(node.id)
  editor.pictures.setLimits({ memory: 18 * 256 * 1024 })
  const states = [rgbaOf(session.grid)]
  for (let i = 0; i < 14; i++) {
    drawStroke(editor, [
      [20, 20 + i * 30],
      [580, 20 + i * 30]
    ])
    states.push(rgbaOf(session.grid))
    // oxlint-disable-next-line no-await-in-loop -- each stroke is kept before the next, as by hand
    await editor.pictures.settled()
  }
  await session.close()
  const store = expectDefined(pictureStoreOf(editor.graph), 'picture store')
  expect([...store.states.values()].filter((state) => !state.grid).length).toBeGreaterThan(5)
  return { editor, node, states, store }
}

const undo = (editor: Editor, times: number) => {
  for (let i = 0; i < times; i++) editor.undoAction()
}

const fileOf = async (editor: Editor) => new Uint8Array(await exportFigFile(editor.graph))

/** The pixels the layer called Photo shows in a file. */
async function pixelsIn(file: Uint8Array): Promise<Uint8Array> {
  const graph: SceneGraph = await parseFigFile(file)
  const photo = [...graph.getAllNodes()].find((node) => node.name === 'Photo')
  const hash = expectDefined(photo?.fills.at(0)?.imageHash, 'picture of the layer')
  const pixels = await decodePicture(expectDefined(graph.images.get(hash), 'picture'), null)
  return rgbaOf(expectDefined(pixels, 'pixels'))
}

const isSame = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0

describe('a save of painted pictures', () => {
  test('has them after closing without saving was chosen and the document stayed open', async () => {
    const { editor, states } = await painted()
    await editor.pictures.discard()
    undo(editor, 9)
    expect(isSame(await pixelsIn(await fileOf(editor)), states[5])).toBe(true)
  })

  test('has them when undo goes back to older pixels while the file is being made', async () => {
    const { editor, states } = await painted()
    for (const wait of [0, 1, 4, 12]) {
      const saving = fileOf(editor)
      // oxlint-disable no-await-in-loop -- one save at a time
      if (wait > 0) await delay(wait)
      undo(editor, 3)
      const pixels = await pixelsIn(await saving)
      expect(states.some((state) => isSame(state, pixels))).toBe(true)
      // oxlint-enable no-await-in-loop
    }
    expect(isSame(await pixelsIn(await fileOf(editor)), states[2])).toBe(true)
  })

  test('fails and names the layer when they cannot be read, until they can again', async () => {
    const { editor, states, store } = await painted()
    const load = store.load
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
    store.load = () => Promise.reject(new Error('The disk is gone'))
    undo(editor, 9)
    try {
      await expect(fileOf(editor)).rejects.toThrow('The picture on “Photo” could not be read')
      await expect(fileOf(editor)).rejects.toThrow('nothing was saved')
      store.load = () => Promise.resolve(null)
      await expect(fileOf(editor)).rejects.toThrow('nothing was saved')
    } finally {
      warn.mockRestore()
    }
    store.load = load
    expect(isSame(await pixelsIn(await fileOf(editor)), states[5])).toBe(true)
  })

  test('works after a redo to a picture that can be read', async () => {
    const { editor, states, store } = await painted()
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
    store.load = () => Promise.resolve(null)
    undo(editor, 9)
    await expect(fileOf(editor)).rejects.toThrow('nothing was saved')
    for (let i = 0; i < 9; i++) editor.redoAction()
    expect(isSame(await pixelsIn(await fileOf(editor)), states[14])).toBe(true)
    warn.mockRestore()
  })

  test('is not refused for a picture that was missing before, as in a damaged file', async () => {
    const editor = openEditor()
    const name = `px-${'0'.repeat(32)}`
    const pageId = editor.graph.getPages()[0].id
    editor.graph.createNode('RECTANGLE', pageId, { name: 'Lost', fills: [imageFill(name)] })
    const plain = await parseFigFile(await fileOf(editor))
    expect([...plain.getAllNodes()].some((node) => node.name === 'Lost')).toBe(true)

    // Nor when something else was painted in that document.
    await editor.pictures.addEmpty({ width: 30, height: 30, center: { x: 0, y: 0 } })
    const both = await parseFigFile(await fileOf(editor))
    expect([...both.getAllNodes()].filter((node) => node.fills[0]?.imageHash)).toHaveLength(2)
  })
})
