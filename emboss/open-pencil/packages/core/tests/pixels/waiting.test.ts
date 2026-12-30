import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { delay } from 'es-toolkit'

import type { TileEdit, TileGrid } from '@open-pencil/pixels'
import { createDeferred } from '@open-pencil/std/async'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'
import type { PictureSession, StrokeOptions } from '#core/pixels'
import { decodePicture } from '#core/pixels/decode'
import { Session } from '#core/pixels/session'

import { closeEditors, drawStroke, imageFill, pictureDocument, rgbaOf, shownHash } from './helpers'
import { diskJournals } from './journal-root'
import { startWorkers, stopWorkers } from './workers'

afterAll(closeEditors)

const BIG: StrokeOptions = {
  size: 700,
  hardness: 0.3,
  flow: 0.6,
  spacing: 0.1,
  opacity: 0.8,
  color: [255, 0, 0]
}

let folder = ''
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'painting-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

afterAll(stopWorkers)

/** Resolves once pixels that undo went back to are there. */
async function rested(session: PictureSession): Promise<void> {
  expect(session).toBeInstanceOf(Session)
  if (session instanceof Session) await session.rest()
}

/** What a call came to: its result, why it was refused, or that it never ends. */
const outcome = (call: Promise<unknown>, ms = 4000) =>
  Promise.race([call.then(() => 'done', String), delay(ms).then(() => 'hangs')])

/** Two pictures, and a big stroke on the first that workers are still finishing. */
async function finishing() {
  const made = pictureDocument(1300, 1000)
  const { editor, node, pageId, hash } = made
  const other = editor.graph.createNode('RECTANGLE', pageId, {
    name: 'Other',
    width: 1300,
    height: 1000,
    fills: [imageFill(hash)]
  })
  editor.pictures.useWorkers(startWorkers(2))
  const session = await editor.pictures.open(node.id)
  const stroke = session.beginStroke(BIG)
  for (let i = 0; i < 12; i++) stroke.add([{ x: 100 + i * 80, y: 400, pressure: 1 }])
  stroke.end()
  expect(session.drawing).toBe(true)
  return { ...made, session, other }
}

/** An edit that waits for `go`, then turns one tile's first pixel. */
function slowEdit() {
  const { promise, resolve: go } = createDeferred<undefined>()
  const edit = async (grid: TileGrid): Promise<TileEdit> => {
    await promise
    const [key, tile] = [...grid.tiles][0]
    const next = tile.slice()
    next[3] = 7
    return { before: new Map([[key, tile]]), after: new Map([[key, next]]) }
  }
  return { edit, go: () => go(undefined) }
}

describe('a layer deleted while its picture is being worked on', () => {
  test('lets another picture open while a big stroke finishes, and later ones', async () => {
    const { editor, node, session, other } = await finishing()
    const opening = editor.pictures.open(other.id)
    await Promise.resolve()
    editor.graph.deleteNode(node.id)
    expect(await outcome(opening)).toBe('done')
    expect(session.closed).toBe(true)
    expect(await outcome(editor.pictures.open(other.id))).toBe('done')
    expect(editor.pictures.session?.nodeId).toBe(other.id)
  }, 20_000)

  test('refuses a copy of its pixels, and new pictures still work', async () => {
    await import('#core/pixels/actions')
    const { editor, node, other } = await finishing()
    const copying = editor.pictures.copyToNewLayer()
    await delay(0)
    editor.graph.deleteNode(node.id)
    expect(await outcome(copying)).toContain('no longer open')
    const empty = { width: 10, height: 10, center: { x: 0, y: 0 } }
    expect(await outcome(editor.pictures.addEmpty(empty))).toBe('done')
    expect(await outcome(editor.pictures.open(other.id))).toBe('done')
  }, 20_000)

  test('ends a slow edit without a step, and the picture opens again after undo', async () => {
    const { editor, node } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    const { edit, go } = slowEdit()
    const applying = outcome(session.apply('Slow edit', edit))
    const stroke = session.beginStroke(BIG)
    stroke.add([{ x: 20, y: 20, pressure: 1 }])
    const opening = outcome(editor.pictures.open(node.id))
    await delay(0)
    editor.select([node.id])
    editor.deleteSelected()
    editor.undoAction()
    stroke.end()
    go()
    expect(await applying).toContain('no longer open')
    expect(await opening).toBe('done')
    expect(editor.undo.peekUndo()?.label).not.toBe('Slow edit')
  })
})

const across = (editor: Editor, y: number) =>
  drawStroke(editor, [
    [20, y],
    [580, y]
  ])

/** How many of the lines at 20, 50, 80 … a picture 600 pixels wide has. */
function linesIn(pixels: Uint8Array): number {
  let lines = 0
  for (let y = 20; y < 440; y += 30) {
    const at = (y * 600 + 300) * 4
    if (pixels[at] === 255 && pixels[at + 1] === 0 && pixels[at + 2] === 0) lines++
  }
  return lines
}

const isSame = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0

describe('undo to pixels that memory let go of', () => {
  /** Fourteen lines, most of which only the journal still has, read back slowly. */
  async function painted() {
    const { editor, node } = pictureDocument(600, 560)
    editor.pictures.keepJournal({ id: () => 'document', root: diskJournals(folder) })
    const session = await editor.pictures.open(node.id)
    editor.pictures.setLimits({ memory: 18 * 256 * 1024 })
    const states: Uint8Array[] = [rgbaOf(session.grid)]
    for (let i = 0; i < 14; i++) {
      across(editor, 20 + i * 30)
      states.push(rgbaOf(session.grid))
      // oxlint-disable-next-line no-await-in-loop -- each stroke is kept before the next, as by hand
      await editor.pictures.settled()
    }
    return { editor, node, session, states }
  }

  const undo = (editor: Editor, times: number) => {
    for (let i = 0; i < times; i++) editor.undoAction()
  }

  test('a slow edit that ends meanwhile is refused, and what was undone stays undone', async () => {
    const { editor, session, states } = await painted()
    const { edit, go } = slowEdit()
    const applying = outcome(session.apply('Slow edit', edit))
    await delay(0)
    undo(editor, 6)
    go()
    expect(await applying).toContain('changed while')
    await rested(session)
    expect(linesIn(rgbaOf(session.grid))).toBe(linesIn(states[8]))
    expect(isSame(rgbaOf(session.grid), states[8])).toBe(true)
    // Every one of them can still be redone.
    for (let i = 0; i < 6; i++) editor.redoAction()
    await rested(session)
    expect(linesIn(rgbaOf(session.grid))).toBe(linesIn(states[14]))
    expect(isSame(rgbaOf(session.grid), states[14])).toBe(true)
  })

  test('a stroke drawn before they are back lands on them, not on what was undone', async () => {
    const { editor, session, states } = await painted()
    undo(editor, 5)
    undo(editor, 1)
    across(editor, 500)
    await rested(session)
    const pixels = rgbaOf(session.grid)
    editor.undoAction()
    await rested(session)
    expect(linesIn(rgbaOf(session.grid))).toBe(linesIn(states[8]))
    expect(isSame(rgbaOf(session.grid), states[8])).toBe(true)

    const plain = pictureDocument(600, 560)
    const { grid } = await plain.editor.pictures.open(plain.node.id)
    for (let i = 0; i < 8; i++) across(plain.editor, 20 + i * 30)
    across(plain.editor, 500)
    expect(isSame(pixels, rgbaOf(grid))).toBe(true)
  })

  test('a layer shows them again without its picture open, and a copy takes them', async () => {
    const { editor, node, session, states } = await painted()
    await session.close()
    undo(editor, 9)
    const name = shownHash(editor, node.id)
    const bytes = () => editor.graph.images.get(name)
    for (let i = 0; i < 200 && !bytes(); i++) await delay(5)
    const pixels = await decodePicture(expectDefined(bytes(), 'picture'), null)
    const shown = rgbaOf(expectDefined(pixels, 'pixels'))
    expect(linesIn(shown)).toBe(5)
    expect(isSame(shown, states[5])).toBe(true)
  })
})
