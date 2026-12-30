import { afterAll, describe, expect, test } from 'bun:test'

import { decodePNG, encodePNG, rectangleMask, TileGrid } from '@open-pencil/pixels'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  closeEditors,
  drawStroke,
  imageFill,
  pictureDocument,
  RED,
  rgbaOf,
  savedAndReopened,
  shownHash
} from './helpers'

afterAll(closeEditors)

const LINE: [number, number][] = [
  [40, 40],
  [250, 200]
]

describe('painting on a picture', () => {
  test('undo and redo give back identical pixels, and the stored image stays', async () => {
    const { editor, node, hash, original } = pictureDocument()
    const stored = expectDefined(editor.graph.images.get(hash), 'stored image').slice()
    const session = await editor.pictures.open(node.id)
    expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))

    const states = [rgbaOf(session.grid)]
    for (const x of [30, 90, 270]) {
      drawStroke(editor, [
        [x, 10],
        [x, 270]
      ])
      states.push(rgbaOf(session.grid))
    }
    expect(session.colorAt(90, 100)).toEqual([255, 0, 0, 255])
    for (let i = 2; i >= 0; i--) {
      editor.undoAction()
      expect(rgbaOf(session.grid)).toEqual(states[i])
    }
    expect(shownHash(editor, node.id)).toBe(hash)
    for (let i = 1; i <= 3; i++) {
      editor.redoAction()
      expect(rgbaOf(session.grid)).toEqual(states[i])
    }
    expect(editor.graph.images.get(hash)).toEqual(stored)
  })

  test('one stroke is one step, and a cancelled one leaves nothing', async () => {
    const { editor, node, hash, original } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    const before = editor.undo.stacks.undo.length
    const stroke = session.beginStroke(RED)
    stroke.add([{ x: 20, y: 20, pressure: 1 }])
    stroke.add([{ x: 200, y: 200, pressure: 1 }])
    expect(session.colorAt(100, 100)).toEqual([255, 0, 0, 255])
    stroke.cancel()
    expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))
    expect(shownHash(editor, node.id)).toBe(hash)
    expect(editor.undo.stacks.undo.length).toBe(before)
    drawStroke(editor, LINE)
    expect(editor.undo.stacks.undo.length).toBe(before + 1)
  })

  test('undo while the pen is down ends the stroke and takes it back', async () => {
    const { editor, node, original } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    const stroke = session.beginStroke(RED)
    stroke.add([{ x: 20, y: 20, pressure: 1 }])
    stroke.add([{ x: 200, y: 200, pressure: 1 }])
    editor.undoAction()
    expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))
    editor.redoAction()
    expect(session.colorAt(100, 100)).toEqual([255, 0, 0, 255])
  })

  test('design steps and paint steps undo in the order they were made', async () => {
    const { editor, node, original } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    drawStroke(editor, LINE)
    const first = rgbaOf(session.grid)
    editor.updateNodeWithUndo(node.id, { x: 500, opacity: 0.5 }, 'Move')
    drawStroke(editor, [
      [10, 270],
      [290, 270]
    ])
    const second = rgbaOf(session.grid)
    const at = () => editor.graph.getNode(node.id)

    editor.undoAction()
    expect(rgbaOf(session.grid)).toEqual(first)
    expect(at()?.x).toBe(500)
    editor.undoAction()
    expect(rgbaOf(session.grid)).toEqual(first)
    expect(at()?.x).toBe(0)
    editor.undoAction()
    expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))
    for (let i = 0; i < 3; i++) editor.redoAction()
    expect(rgbaOf(session.grid)).toEqual(second)
    expect(at()?.opacity).toBe(0.5)
  })

  test('undo and redo work after the picture was closed, and it opens as it was left', async () => {
    const { editor, node, original } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    drawStroke(editor, LINE)
    const painted = rgbaOf(session.grid)
    await session.close()
    expect(session.closed).toBe(true)
    expect(editor.pictures.session).toBeNull()
    editor.undoAction()
    const again = await editor.pictures.open(node.id)
    expect(rgbaOf(again.grid)).toEqual(rgbaOf(original))
    await again.close()
    editor.redoAction()
    expect(rgbaOf((await editor.pictures.open(node.id)).grid)).toEqual(painted)
  })

  test('a selection keeps paint inside it, and is a step of its own while open', async () => {
    const { editor, node, original } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    const before = editor.undo.stacks.undo.length
    const mask = rectangleMask(session.width, session.height, { x0: 0, y0: 0, x1: 100, y1: 280 })
    session.setSelection(mask, 'Select')
    drawStroke(editor, LINE)
    expect(session.colorAt(60, 55)).toEqual([255, 0, 0, 255])
    expect(session.colorAt(145, 120)).toEqual(original.colorAt(145, 120))
    editor.undoAction()
    editor.undoAction()
    expect(session.selection).toBeNull()
    editor.redoAction()
    expect(session.selection?.equals(mask)).toBe(true)
    editor.redoAction()
    await session.close()
    // Only what changed the document stays in the history.
    expect(editor.undo.stacks.undo.length).toBe(before + 1)
  })

  test('moving selected pixels takes the selection along, as one step', async () => {
    const { editor, node, original } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    const mask = rectangleMask(session.width, session.height, { x0: 16, y0: 0, x1: 48, y1: 32 })
    session.setSelection(mask, 'Select')
    const move = session.beginTransform()
    move.setMatrix([1, 0, 0, 1, 100, 100], 'hard')
    move.commit()
    expect(session.colorAt(120, 105)).toEqual(original.colorAt(20, 5))
    expect(session.colorAt(20, 5)[3]).toBe(0)
    expect(session.selection?.equals(mask)).toBe(false)
    editor.undoAction()
    expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))
    expect(session.selection?.equals(mask)).toBe(true)
  })

  test('apply is one step and hands out a copy', async () => {
    const { editor, node, original } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    await session
      .apply('Clear', (grid) => {
        grid.tiles.clear()
        return { before: new Map(original.tiles), after: new Map() }
      })
      .catch(() => undefined)
    // A made-up edit whose tiles are not the picture's is refused, and nothing changed.
    expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))
    await session.apply('Clear', (grid) => ({
      before: new Map(grid.tiles),
      after: new Map([...grid.tiles.keys()].map((key) => [key, undefined]))
    }))
    expect(rgbaOf(session.grid).every((value) => value === 0)).toBe(true)
    editor.undoAction()
    expect(rgbaOf(session.grid)).toEqual(rgbaOf(original))
  })

  test('deleting the layer ends the session, and undo brings the painted layer back', async () => {
    const { editor, node } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    drawStroke(editor, LINE)
    const painted = rgbaOf(session.grid)
    editor.select([node.id])
    editor.deleteSelected()
    expect(editor.graph.getNode(node.id)).toBeUndefined()
    expect(session.closed).toBe(true)
    editor.undoAction()
    expect(rgbaOf((await editor.pictures.open(node.id)).grid)).toEqual(painted)
  })
})

describe('saving a painted picture', () => {
  test('comes back byte for byte, with the colour of see-through pixels', async () => {
    const { editor, node } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    drawStroke(editor, LINE)
    const { graph } = await savedAndReopened(editor)
    const layer = expectDefined(
      [...graph.getAllNodes()].find(({ name }) => name === 'Photo'),
      'reopened layer'
    )
    const name = expectDefined(layer.fills.at(0)?.imageHash, 'reopened picture')
    // The file knows nothing of painting: its picture has an ordinary name.
    expect(name).toMatch(/^[0-9a-f]{40}$/)
    const bytes = expectDefined(graph.images.get(name), 'reopened image')
    expect(rgbaOf(await decodePNG(bytes))).toEqual(rgbaOf(session.grid))
  })

  test('leaves out what only undo or a stroke in progress holds', async () => {
    const { editor, node, original } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    drawStroke(editor, LINE)
    const first = shownHash(editor, node.id)
    drawStroke(editor, [
      [10, 270],
      [290, 270]
    ])
    const shown = rgbaOf(session.grid)
    const undone = shownHash(editor, node.id)
    const stroke = session.beginStroke(RED)
    stroke.add([{ x: 150, y: 20, pressure: 1 }])
    stroke.add([{ x: 290, y: 20, pressure: 1 }])

    const { graph } = await savedAndReopened(editor)
    const pictures = await Promise.all(
      [...graph.images.values()].map(async (bytes) => rgbaOf(await decodePNG(bytes)))
    )
    // The layer's picture, and the original it was painted from.
    expect(pictures).toHaveLength(2)
    expect(pictures).toContainEqual(shown)
    expect(pictures).toContainEqual(rgbaOf(original))
    stroke.end()
    expect(first).not.toBe(undone)
  })

  test('a document nobody painted in saves the same bytes as before', async () => {
    const { editor, node } = pictureDocument()
    const before = (await savedAndReopened(editor)).file
    await (await editor.pictures.open(node.id)).close()
    expect((await savedAndReopened(editor)).file).toEqual(before)
  })
})

describe('layers that share a picture', () => {
  test('painting one leaves the other', async () => {
    const { editor, pageId, node, hash } = pictureDocument()
    const other = editor.graph.createNode('RECTANGLE', pageId, {
      name: 'Other',
      width: 100,
      height: 100,
      fills: [imageFill(hash)]
    })
    await editor.pictures.open(node.id)
    drawStroke(editor, LINE)
    expect(shownHash(editor, node.id)).not.toBe(hash)
    expect(shownHash(editor, other.id)).toBe(hash)
  })

  test('a copy of a painted layer keeps its picture when the first is painted on', async () => {
    const { editor, node } = pictureDocument()
    const session = await editor.pictures.open(node.id)
    drawStroke(editor, LINE)
    const first = rgbaOf(session.grid)
    editor.select([node.id])
    editor.duplicateSelected()
    const copy = expectDefined([...editor.state.selectedIds].at(0), 'copy')
    expect(copy).not.toBe(node.id)
    drawStroke(editor, [
      [10, 270],
      [290, 270]
    ])
    expect(rgbaOf((await editor.pictures.open(copy)).grid)).toEqual(first)
  })
})

describe('what cannot be painted on', () => {
  test('is refused with a reason', async () => {
    const { editor, pageId } = pictureDocument()
    const plain = editor.graph.createNode('RECTANGLE', pageId, { width: 10, height: 10 })
    const answer = editor.pictures.canOpen(plain.id)
    expect(answer.ok).toBe(false)
    if (!answer.ok) expect(answer.reason.length).toBeGreaterThan(10)
    expect(editor.pictures.open(plain.id)).rejects.toThrow()
    const hash = editor.storeImage(new Uint8Array(encodePNG(new TileGrid(4, 4))))
    const locked = editor.graph.createNode('RECTANGLE', pageId, {
      locked: true,
      fills: [imageFill(hash)]
    })
    expect(editor.pictures.canOpen(locked.id).ok).toBe(false)
  })
})
