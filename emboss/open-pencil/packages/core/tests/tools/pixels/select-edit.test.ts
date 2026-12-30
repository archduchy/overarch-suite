import { afterAll, describe, expect, test } from 'bun:test'

import { expectDefined } from '@open-pencil/test-support/assert'

import {
  closeEditors,
  getTool,
  refused,
  reopenedPixels,
  rgba,
  setup,
  share,
  shownPixels
} from './helpers'

afterAll(closeEditors)

const box = { action: 'rectangle', x: 16, y: 16, width: 10, height: 8 }

describe('select_pixels', () => {
  test('answers how much is selected, combines, and changes no document', async () => {
    const { editor, call, id, hash } = setup()
    const first = await call('select_pixels', { id, ...box })
    expect(first).toMatchObject({
      selected_pixels: 80,
      bounds: { x: 16, y: 16, width: 10, height: 8 }
    })
    const added = await call('select_pixels', { id, ...box, x: 40, combine: 'add' })
    expect(added.selected_pixels).toBe(160)
    const less = await call('select_pixels', { id, ...box, combine: 'subtract' })
    expect(less.selected_pixels).toBe(80)
    const grown = await call('select_pixels', { id, action: 'grow', amount: 2 })
    expect(grown.selected_pixels).toBeGreaterThan(80)
    const inverted = await call('select_pixels', { id, action: 'invert' })
    expect(Number(inverted.selected_pixels)).toBeLessThan(64 * 48)
    expect(await call('select_pixels', { id, action: 'none' })).toMatchObject({ selection: 'none' })
    for (const args of [
      { action: 'ellipse', x: 0, y: 0, width: 20, height: 20 },
      {
        action: 'polygon',
        points: [
          [0, 0],
          [20, 0],
          [0, 20]
        ]
      },
      { action: 'wand', at: { x: 0, y: 0 } },
      { action: 'color_range', colors: ['#000000'], fuzziness: 100 },
      { action: 'feather', amount: 3 },
      { action: 'shrink', amount: 1 },
      { action: 'all' }
    ]) {
      expect(
        Number((await call('select_pixels', { id, ...args })).selected_pixels)
      ).toBeGreaterThan(0)
    }
    expect(editor.undo.canUndo).toBe(false)
    expect(editor.graph.getNode(id)?.fills.at(0)?.imageHash).toBe(hash)
  })

  test('painting and filling stay inside the selection', async () => {
    const { editor, call, id, original } = setup()
    await call('select_pixels', { id, ...box })
    const answer = await call('edit_pixels', { id, action: 'fill', color: '#FF0000' })
    expect(answer.within_selection).toBe(true)
    const painted = await shownPixels(editor, id)
    expect(painted.colorAt(16, 16)).toEqual([255, 0, 0, 255])
    expect(painted.colorAt(15, 16)).toEqual(original.colorAt(15, 16))
    expect(painted.colorAt(26, 16)).toEqual(original.colorAt(26, 16))
    await call('edit_pixels', { id, action: 'fill', color: '#00FF00', use_selection: false })
    expect((await shownPixels(editor, id)).colorAt(0, 0)).toEqual([0, 255, 0, 255])
  })

  test('the selection of a picture open in the editor is the editor’s own', async () => {
    const { editor, call, id } = setup()
    const session = await editor.pictures.open(id)
    await call('select_pixels', { id, ...box })
    expect(session.selection?.bounds()).toEqual({ x0: 16, y0: 16, x1: 26, y1: 24 })
    editor.undoAction()
    expect(session.selection).toBeNull()
  })

  test('refuses nonsense and a shared board', async () => {
    const { editor, figma, id } = setup()
    const select = (args: Record<string, unknown>) =>
      refused(async () => getTool('select_pixels').execute(figma, { id, ...args }))
    expect((await select({ action: 'rectangle' })).error).toContain('needs x')
    expect((await select({ action: 'grow', amount: 2 })).error).toContain('Nothing is selected')
    expect(() =>
      getTool('select_pixels').execute(figma, { id, action: 'grow', amount: 100_000 })
    ).toThrow('Invalid arguments')
    share(editor)
    expect((await select({ action: 'all' })).error).toContain('shared')
  })
})

const EDITS: Record<string, unknown>[] = [
  { action: 'delete' },
  { action: 'fill', color: '#123456' },
  { action: 'move', dx: 7, dy: -3 },
  { action: 'scale', factor_x: 2 },
  { action: 'rotate', degrees: 30 },
  { action: 'flip', direction: 'horizontal' }
]

describe('edit_pixels', () => {
  test.each(EDITS)('%o is one step that undo takes back exactly', async (args) => {
    const { editor, call, id, original } = setup()
    await call('select_pixels', { id, ...box })
    expect((await call('edit_pixels', { id, ...args })).changed).toBe(true)
    const painted = rgba(await shownPixels(editor, id))
    expect(painted).not.toEqual(rgba(original))
    expect(rgba(await reopenedPixels(editor, 'Photo'))).toEqual(painted)
    editor.undoAction()
    expect(rgba(await shownPixels(editor, id))).toEqual(rgba(original))
    expect(editor.undo.canUndo).toBe(false)
  })

  test('moving by whole pixels is exact, and the selection goes and comes back', async () => {
    const { editor, call, id, original } = setup()
    // The columns it lands on are see-through, so every byte arrives as it was.
    await call('select_pixels', { id, ...box, x: 18 })
    const answer = await call('edit_pixels', { id, action: 'move', dx: 30, dy: 0 })
    expect(answer.selection_moved).toBe(true)
    const moved = await shownPixels(editor, id)
    for (let x = 18; x < 28; x++) expect(moved.colorAt(x + 30, 20)).toEqual(original.colorAt(x, 20))
    expect((await call('select_pixels', { id, action: 'get' })).bounds).toMatchObject({ x: 48 })
    editor.undoAction()
    expect((await call('select_pixels', { id, action: 'get' })).bounds).toMatchObject({ x: 18 })
  })

  test('copies the selected pixels into a layer of their own, in the same place', async () => {
    const { editor, call, id, original, pageId } = setup()
    await call('select_pixels', { id, ...box })
    const answer = await call('edit_pixels', { id, action: 'copy_to_new_layer' })
    const copy = String(answer.id)
    const pixels = await shownPixels(editor, copy)
    expect(pixels.colorAt(20, 20)).toEqual(original.colorAt(20, 20))
    expect(pixels.colorAt(0, 0)[3]).toBe(0)
    expect(editor.graph.getNode(pageId)?.childIds).toEqual([id, copy])
    expect(rgba(await reopenedPixels(editor, 'Photo copy'))).toEqual(rgba(pixels))
    editor.undoAction()
    expect(editor.graph.getNode(copy)).toBeUndefined()
  })

  test('refuses what it cannot do', async () => {
    const { editor, figma, id } = setup()
    const edit = (args: Record<string, unknown>) =>
      refused(async () => getTool('edit_pixels').execute(figma, { id, ...args }))
    expect((await edit({ action: 'move' })).error).toContain('dx or dy')
    expect((await edit({ action: 'fill' })).error).toContain('color')
    expect((await edit({ action: 'rotate' })).error).toContain('degrees')
    expect(() =>
      getTool('edit_pixels').execute(figma, { id, action: 'scale', factor_x: 1e9 })
    ).toThrow('Invalid arguments')
    share(editor)
    expect((await edit({ action: 'delete' })).error).toContain('shared')
    expect(expectDefined(editor.graph.getNode(id), 'layer').fills).toHaveLength(1)
  })
})
