import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { TILE, TileGrid, encodePNG, readTwoLines } from '@open-pencil/pixels'
import { recipeOf } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'
import { exportFigFile } from '#core/io/formats/fig/export'
import { parseFigFile } from '#core/io/formats/fig/read'
import type { JournalRoot, PictureSession } from '#core/pixels'

import {
  closeEditors,
  drawStroke,
  imageFill,
  openEditor,
  RED,
  rgbaOf,
  savedAndReopened
} from '../helpers'
import { diskJournals } from '../journal-root'
import { shownPixels } from './helpers'

afterAll(closeEditors)

let folder = ''
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'painting-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const SIZE = 100
const BLUE = { ...RED, size: 6, color: [0, 0, 255] as [number, number, number] }

const box = (from: number, to: number) => [
  { x: from, y: from },
  { x: to, y: from },
  { x: to, y: to },
  { x: from, y: to }
]
const LINES = readTwoLines({ inner: [box(38, 76)], outer: [box(10, 90)] })

/** A red thing on green whose left edge is 20 pixels wide. */
function softEdge(): TileGrid {
  const rgba = new Uint8ClampedArray(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const isBeside = y < 20 || y >= 80 || x >= 80
      const part = isBeside ? 0 : Math.min(1, Math.max(0, (x - 15) / 20))
      rgba.set([Math.round(255 * part), Math.round(255 * (1 - part)), 0, 255], (y * SIZE + x) * 4)
    }
  }
  return TileGrid.fromRgba(rgba, SIZE, SIZE)
}

async function openSoft(journals?: JournalRoot) {
  const editor = openEditor()
  if (journals) editor.pictures.keepJournal({ id: () => 'document', root: journals })
  const original = softEdge()
  const node = editor.graph.createNode('RECTANGLE', editor.graph.getPages()[0].id, {
    name: 'Photo',
    width: SIZE,
    height: SIZE,
    fills: [imageFill(editor.storeImage(new Uint8Array(encodePNG(original))))]
  })
  return { editor, original, id: node.id, session: await editor.pictures.open(node.id) }
}

/** How much of each pixel along the soft edge a mask shows. */
function edgeOf({ recipes }: PictureSession): number[] {
  const mask = expectDefined(recipes.mask, 'mask')
  return Array.from({ length: 30 }, (_, i) => mask.at(10 + i, 50))
}

const photoIn = (editor: Editor) =>
  expectDefined(
    [...editor.graph.getAllNodes()].find(({ name }) => name === 'Photo'),
    'layer'
  )

const again = (session: PictureSession) => session.recipes.cutTwoLines(LINES, { replaceMask: true })

describe('cutting out a second time', () => {
  test('with the same lines gives the same, however often', async () => {
    const { editor, id, session } = await openSoft()
    await session.recipes.cutTwoLines(LINES)
    const edge = edgeOf(session)
    const shown = await shownPixels(editor, id)
    expect(new Set(edge).size).toBeGreaterThan(10)
    for (let i = 0; i < 2; i++) {
      // oxlint-disable-next-line no-await-in-loop -- each cut follows the one before
      await again(session)
      expect(edgeOf(session)).toEqual(edge)
    }
    expect(await shownPixels(editor, id)).toEqual(shown)
  })

  test('keeps what was painted since, beside and on the edge', async () => {
    const { editor, session } = await openSoft()
    await session.recipes.cutTwoLines(LINES)
    const edge = edgeOf(session)
    drawStroke(
      editor,
      [
        [15, 70],
        [60, 70]
      ],
      BLUE
    )
    await again(session)
    // The blue is new background close by, which moves the edge next to it by a hair.
    const moved = edgeOf(session).filter((value, i) => Math.abs(value - edge[i]) > 3)
    expect(moved).toEqual([])
    expect([session.colorAt(50, 70), session.colorAt(25, 70)]).toEqual([
      [0, 0, 255, 255],
      [0, 0, 255, 255]
    ])
  })

  test('is not misled by an edge that was cleaned meanwhile', async () => {
    const { session } = await openSoft()
    await session.recipes.cutTwoLines(LINES)
    const edge = edgeOf(session)
    await session.apply(
      'Clean the edge',
      ({ tiles }) => {
        const [key, before] = expectDefined([...tiles].at(0), 'tile')
        const after = before.slice()
        for (let x = 15; x < 35; x++) after.set([255, 0, 0, 255], (50 * TILE + x) * 4)
        return { before: new Map([[key, before]]), after: new Map([[key, after]]) }
      },
      { isCleanup: true }
    )
    expect(session.colorAt(20, 50)).toEqual([255, 0, 0, 255])
    await again(session)
    expect(edgeOf(session)).toEqual(edge)
  })

  test('works after the file was closed, and after undo', async () => {
    const { editor, session } = await openSoft()
    await session.recipes.cutTwoLines(LINES)
    const edge = edgeOf(session)
    const { graph } = await savedAndReopened(editor)
    const after = openEditor({ graph })
    const opened = await after.pictures.open(photoIn(after).id)
    await again(opened)
    expect(edgeOf(opened)).toEqual(edge)

    await again(session)
    editor.undoAction()
    await session.rest()
    await again(session)
    expect(edgeOf(session)).toEqual(edge)
  })

  test('works after a crash', async () => {
    const root = diskJournals(folder)
    const { editor, session } = await openSoft(root)
    const copy = new Uint8Array(await exportFigFile(editor.graph))
    await session.recipes.cutTwoLines(LINES)
    const edge = edgeOf(session)
    drawStroke(
      editor,
      [
        [45, 70],
        [60, 70]
      ],
      BLUE
    )
    await editor.pictures.settled()

    const after = openEditor({ graph: await parseFigFile(copy) })
    after.pictures.keepJournal({ id: () => 'document', root })
    await after.pictures.recover()
    const opened = await after.pictures.open(photoIn(after).id)
    expect(edgeOf(opened)).toEqual(edge)
    await again(opened)
    expect(edgeOf(opened)).toEqual(edge)
    expect(opened.colorAt(50, 70)).toEqual([0, 0, 255, 255])
  })

  test('without the mask the layer has its own colours again', async () => {
    const { editor, id, original, session } = await openSoft()
    await session.recipes.cutTwoLines(LINES)
    expect(rgbaOf(session.grid)).not.toEqual(rgbaOf(original))
    await session.recipes.removeMask()
    expect(recipeOf(expectDefined(editor.graph.getNode(id), 'layer'))?.mask).toBeUndefined()
    expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))
    expect(await shownPixels(editor, id)).toEqual(rgbaOf(original))
  })
})
