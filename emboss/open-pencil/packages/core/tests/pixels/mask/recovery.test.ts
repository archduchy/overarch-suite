import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  truncateSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { SceneGraph } from '@open-pencil/scene-graph'
import { recipeOf } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'
import { exportFigFile } from '#core/io/formats/fig/export'
import { parseFigFile } from '#core/io/formats/fig/read'

import { closeEditors, drawStroke, openEditor, pictureDocument, RED } from '../helpers'
import { diskJournals } from '../journal-root'
import { leftOf, shownPixels } from './helpers'

afterAll(closeEditors)

let folder = ''
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'painting-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const keepIn = (editor: Editor, name: string) =>
  editor.pictures.keepJournal({ id: () => 'document', root: diskJournals(join(folder, name)) })

function journalFile(name: string): string {
  const files = readdirSync(join(folder, name, 'document'))
  return join(folder, name, 'document', expectDefined(files.at(0), 'journal'))
}

const layerNamed = (graph: SceneGraph, name: string) =>
  [...graph.getAllNodes()].find((node) => node.name === name)

const copyOf = async (editor: Editor) => new Uint8Array(await exportFigFile(editor.graph))

function line(editor: Editor, y: number, more: Partial<typeof RED> = {}): void {
  drawStroke(
    editor,
    [
      [20, y],
      [280, y]
    ],
    { ...RED, ...more }
  )
}

/** What a layer shows, and what it is made with but for the names of its pictures. */
async function stateOf(editor: Editor, name = 'Photo'): Promise<string> {
  const node = expectDefined(layerNamed(editor.graph, name), 'layer')
  // Read into memory, as only painting needs it there.
  const session = await editor.pictures.open(node.id)
  const recipe = recipeOf(node)
  const mask = recipe?.mask && { ...recipe.mask, image: '' }
  const pixels = Bun.hash(await shownPixels(editor, node.id))
  return JSON.stringify([String(pixels), mask, session.width])
}

/** The document as it opens from its last copy, with the first `size` bytes of its journal. */
async function reopened(copy: Uint8Array, journal: string, size: number, to: string) {
  mkdirSync(join(folder, to, 'document'), { recursive: true })
  const file = join(folder, to, 'document', '1.px')
  copyFileSync(journal, file)
  truncateSync(file, size)
  const editor = openEditor({ graph: await parseFigFile(copy) })
  keepIn(editor, to)
  return { editor, found: await editor.pictures.recover() }
}

describe('a masked layer after a crash', () => {
  test('comes back at every point of the journal with picture and mask as they were', async () => {
    const { editor, node } = pictureDocument()
    keepIn(editor, 'journals')
    const copies = [await copyOf(editor)]
    const states = new Set([await stateOf(editor)])
    const sizes: number[] = []
    const settle = async () => {
      await editor.pictures.settled()
      sizes.push(statSync(journalFile('journals')).size)
      states.add(await stateOf(editor))
    }
    const last: string[] = []
    const actions = [
      async () => line(editor, 40),
      async () => {
        const session = await editor.pictures.open(node.id)
        session.setSelection(leftOf(session, 170), 'Select')
        await session.recipes.addMask('selection')
        session.setSelection(null, 'Deselect')
      },
      async () => line(editor, 80),
      async () => {
        await editor.pictures.open(node.id, 'mask')
        line(editor, 120, { erase: true })
      },
      async () => {
        const session = await editor.pictures.open(node.id)
        await session.recipes.setMask('Density', { density: 0.6, feather: 4 })
      },
      async () => line(editor, 160),
      async () => editor.undoAction(),
      async () => {
        await expectDefined(editor.pictures.session, 'session').recipes.applyMask()
      },
      async () => line(editor, 200)
    ]
    for (const [i, act] of actions.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- each follows the one before
      await act()
      // oxlint-disable-next-line no-await-in-loop -- as above
      await settle()
      last.push([...states].at(-1) ?? '')
      // oxlint-disable-next-line no-await-in-loop -- as above
      if (i === 3) copies.push(await copyOf(editor))
    }

    const journal = journalFile('journals')
    // Whole notes, and cut off a little before and after each, where something is half written.
    const cuts = sizes.flatMap((size) => [size, size - 7, size + 40])
    let run = 0
    for (const [c, copy] of copies.entries()) {
      for (const cut of cuts.filter((size) => size <= expectDefined(sizes.at(-1), 'size'))) {
        // oxlint-disable-next-line no-await-in-loop -- one document at a time
        const after = await reopened(copy, journal, cut, `cut-${run++}`)
        // oxlint-disable-next-line no-await-in-loop -- as above
        const state = await stateOf(after.editor)
        expect(states.has(state), `copy ${c}, journal cut at ${cut}`).toBe(true)
        const whole = sizes.indexOf(cut)
        if (c === 0 && whole !== -1 && whole !== 6) expect(state).toBe(last[whole])
        // oxlint-disable-next-line no-await-in-loop -- as above
        await after.editor.pictures.dispose()
      }
    }
    expect(run).toBeGreaterThan(40)
  }, 120_000)

  test('is left as the copy has it, when that is as new', async () => {
    const { editor, node } = pictureDocument()
    keepIn(editor, 'journals')
    const session = await editor.pictures.open(node.id)
    await session.recipes.addMask('all')
    line(editor, 100)
    await editor.pictures.settled()
    const state = await stateOf(editor)
    const size = statSync(journalFile('journals')).size
    const after = await reopened(await copyOf(editor), journalFile('journals'), size, 'again')
    expect(after.found).toBe(0)
    expect(await stateOf(after.editor)).toBe(state)
  })

  test('comes back though its layer is not in the copy, also after the journal was tidied', async () => {
    const { editor, pageId } = pictureDocument()
    keepIn(editor, 'journals')
    const copy = await copyOf(editor)
    const id = await editor.pictures.addEmpty({
      width: 90,
      height: 70,
      center: { x: 400, y: 400 },
      name: 'Later'
    })
    expect(editor.graph.getNode(id)?.parentId).toBe(pageId)
    const session = await editor.pictures.open(id)
    line(editor, 30)
    await session.recipes.addMask('all')
    await editor.pictures.open(id, 'mask')
    line(editor, 40, { erase: true, size: 8 })
    // A journal that is too large is written anew.
    editor.pictures.setLimits({ journal: 1 })
    await editor.pictures.open(id)
    line(editor, 60)
    for (let i = 0; i < 20; i++) {
      // oxlint-disable-next-line no-await-in-loop -- each may bring on the next
      await editor.pictures.settled()
    }
    const state = await stateOf(editor, 'Later')
    const file = journalFile('journals')
    const after = await reopened(copy, file, statSync(file).size, 'again')
    expect(after.found).toBe(1)
    expect(await stateOf(after.editor, 'Recovered picture')).toBe(state)
  })
})
