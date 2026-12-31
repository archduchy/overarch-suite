import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { sortBy } from 'es-toolkit'

import { computeImageHash } from '@open-pencil/scene-graph/images'
import { recipeOf } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'
import type { PictureSession } from '#core/pixels'
import { pictureStoreOf } from '#core/pixels/images'

import { closeEditors, drawStroke, pictureDocument, RED } from '../helpers'
import { diskJournals } from '../journal-root'
import { leftOf, shownPixels } from './helpers'

afterAll(closeEditors)

const KB = 1024
let folder = ''
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'painting-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

/** The same numbers every time, spread over 0 to 1. */
function numbers(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
}

function stroke(editor: Editor, next: () => number, erase: boolean): void {
  const grey = Math.floor(next() * 256)
  const point = (): [number, number] => [Math.floor(next() * 300), Math.floor(next() * 280)]
  drawStroke(editor, [point(), point()], { ...RED, size: 24, color: [grey, 90, 200], erase })
}

/** One step of any kind that suits the layer as it is. */
async function anyStep(editor: Editor, id: string, next: () => number): Promise<void> {
  const { pictures } = editor
  const isMasked = recipeOf(expectDefined(editor.graph.getNode(id), 'layer')) !== null
  const kind = next()
  if (!isMasked) {
    const session = await pictures.open(id)
    if (kind < 0.5) stroke(editor, next, kind < 0.1)
    else await session.recipes.addMask(kind < 0.8 ? 'all' : 'nothing')
    return
  }
  const part = kind < 0.45 ? 'source' : 'mask'
  const open = pictures.session
  const session: PictureSession = open?.part === part ? open : await pictures.open(id, part)
  if (kind < 0.8) stroke(editor, next, next() < 0.3)
  else if (kind < 0.86) await session.recipes.setMask('Density', { density: next() })
  else if (kind < 0.9) await session.recipes.setMask('Feather', { feather: Math.floor(next() * 9) })
  else if (kind < 0.94) await session.recipes.changeMask('Invert', (mask) => mask.invert())
  else if (kind < 0.97) await session.recipes.applyMask()
  else await session.recipes.removeMask()
}

const shownIn = async (editor: Editor, id: string) => {
  const { pluginData } = expectDefined(editor.graph.getNode(id), 'layer')
  const entries = sortBy(pluginData, ['key'])
  return `${computeImageHash(await shownPixels(editor, id))} ${JSON.stringify(entries)}`
}

/** Takes `count` steps, and checks what each undo and redo of them leads to. */
async function backAndForth(count: number, memory: number, seed: number): Promise<void> {
  const { editor, node } = pictureDocument()
  const { undo } = editor
  editor.pictures.keepJournal({ id: () => 'document', root: diskJournals(folder) })
  editor.pictures.setLimits({ memory })
  const next = numbers(seed)
  await editor.pictures.open(node.id)
  const seen = [await shownIn(editor, node.id)]
  while (undo.stacks.undo.length < count) {
    const before = undo.stacks.undo.length
    // oxlint-disable-next-line no-await-in-loop -- each step follows the one before
    await anyStep(editor, node.id, next)
    // A stroke that changes nothing is no step.
    // oxlint-disable-next-line no-await-in-loop -- as above
    if (undo.stacks.undo.length > before) seen.push(await shownIn(editor, node.id))
  }
  const store = expectDefined(pictureStoreOf(editor.graph), 'painted pictures')
  await editor.pictures.settled()
  if (Number.isFinite(memory)) expect(store.bytes).toBeLessThan(memory * 1.5)
  for (let i = count - 1; i >= 0; i--) {
    editor.undoAction()
    // oxlint-disable-next-line no-await-in-loop -- as above
    expect(await shownIn(editor, node.id), `after undoing step ${i + 1}`).toBe(seen[i])
  }
  for (let i = 1; i <= count; i++) {
    editor.redoAction()
    // oxlint-disable-next-line no-await-in-loop -- as above
    expect(await shownIn(editor, node.id), `after redoing step ${i}`).toBe(seen[i])
  }
}

describe('the history of a masked layer', () => {
  test('leads through 200 mixed steps and back to the same pixels', async () => {
    await backAndForth(200, Number.POSITIVE_INFINITY, 7)
  }, 120_000)

  test('does so with little memory, where most of it is in the journal', async () => {
    await backAndForth(80, 8000 * KB, 11)
  }, 120_000)

  test('keeps picture and mask together when its oldest strokes are dropped', async () => {
    const { editor, node } = pictureDocument()
    const notices: string[] = []
    editor.pictures.onNotice((message) => notices.push(message))
    const session = await editor.pictures.open(node.id)
    session.setSelection(leftOf(session, 200), 'Select')
    await session.recipes.addMask('selection')
    await session.recipes.setMask('Density', { density: 0.7 })
    const next = numbers(3)
    editor.pictures.setLimits({ memory: 9000 * KB })
    for (let i = 0; i < 40; i++) {
      // oxlint-disable-next-line no-await-in-loop -- each step follows the one before
      await editor.pictures.open(node.id, i % 3 === 0 ? 'mask' : 'source')
      stroke(editor, next, false)
      if (i === 20) {
        // oxlint-disable-next-line no-await-in-loop -- as above
        await editor.pictures.session?.recipes.setMask('Density', { density: 0.4 })
      }
    }
    expect(notices.length).toBeGreaterThan(0)
    const labels = editor.undo.stacks.undo.map(({ label }) => label)
    expect(labels.filter((label) => label === 'Density')).toHaveLength(2)
    expect(labels).toContain('Add mask')
    expect(labels.filter((label) => label === 'Paint').length).toBeLessThan(40)
    const seen = [await shownIn(editor, node.id)]
    while (editor.undo.stacks.undo.length > 0) {
      editor.undoAction()
      // oxlint-disable-next-line no-await-in-loop -- as above
      seen.push(await shownIn(editor, node.id))
    }
    for (const past of seen.toReversed().slice(1)) {
      editor.redoAction()
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await shownIn(editor, node.id)).toBe(past)
    }
  }, 60_000)
})
