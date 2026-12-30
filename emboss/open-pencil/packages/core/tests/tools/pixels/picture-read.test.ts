import { afterAll, describe, expect, test } from 'bun:test'

import { ck, closeEditors, imageFill } from '#core-tests/pixels/helpers'

import { expectDefined } from '@open-pencil/test-support/assert'

import { storeImage } from '#core/figma-api/images'

import { getTool, refused, reopenedPixels, rgba, setup, shownPixels, share } from './helpers'

afterAll(closeEditors)

describe('edit_picture', () => {
  test('a new picture is empty, takes paint, is saved, and goes with undo', async () => {
    const { editor, call, pageId } = setup()
    const made = await call('edit_picture', { action: 'new', width: 40, height: 30, x: 5, y: 6 })
    const id = String(made.id)
    expect(editor.graph.getNode(id)).toMatchObject({ x: 5, y: 6, width: 40, height: 30 })
    expect(rgba(await shownPixels(editor, id)).every((value) => value === 0)).toBe(true)
    await call('paint', {
      id,
      action: 'stroke',
      color: '#FF0000',
      size: 4,
      strokes: [{ points: [[10, 10]] }]
    })
    expect((await reopenedPixels(editor, 'Picture')).colorAt(10, 10)).toEqual([255, 0, 0, 255])
    editor.undoAction()
    editor.undoAction()
    expect(editor.graph.getNode(id)).toBeUndefined()
    expect(editor.graph.getNode(pageId)?.childIds).toHaveLength(1)
  })

  test('turns layers into one picture, keeps them hidden, and undoes in one step', async () => {
    const { editor, call, pageId } = setup()
    const solid = { type: 'SOLID' as const, color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1 }
    const red = editor.graph.createNode('RECTANGLE', pageId, {
      x: 100,
      y: 50,
      width: 30,
      height: 20,
      fills: [{ ...solid, visible: true }]
    })
    const made = await call('edit_picture', { action: 'from_layers', ids: [red.id], scale: 2 })
    expect([made.width, made.height]).toEqual([60, 40])
    const id = String(made.id)
    expect(editor.graph.getNode(id)).toMatchObject({ x: 100, y: 50, width: 30, height: 20 })
    expect(editor.graph.getNode(red.id)?.visible).toBe(false)
    expect((await shownPixels(editor, id)).colorAt(10, 10)).toEqual([255, 0, 0, 255])
    editor.undoAction()
    expect(editor.graph.getNode(id)).toBeUndefined()
    expect(editor.graph.getNode(red.id)?.visible).toBe(true)
  })

  test('info tells the size and the part a cropped layer shows', async () => {
    const { call, id } = setup(
      64,
      48,
      { width: 100, height: 100 },
      {
        imageScaleMode: 'CROP',
        imageTransform: { m00: 0.5, m01: 0, m02: 0.25, m10: 0, m11: 0.5, m12: 0.25 }
      }
    )
    expect(await call('edit_picture', { action: 'info', id })).toMatchObject({
      width: 64,
      height: 48,
      can_edit: true,
      open_in_editor: false,
      shown_area: { x: 16, y: 12, width: 32, height: 24 }
    })
  })

  test('refuses absurd sizes, unknown layers, and a shared board', async () => {
    const { editor, figma, pageId } = setup()
    const edit = (args: Record<string, unknown>) =>
      refused(async () => getTool('edit_picture').execute(figma, args))
    expect((await edit({ action: 'new', width: 16_000, height: 16_000 })).error).toContain(
      'too large'
    )
    expect((await edit({ action: 'new', width: 10 })).error).toContain('height')
    expect((await edit({ action: 'new', width: 10.5, height: 10 })).error).toContain('at least')
    expect((await edit({ action: 'from_layers', ids: ['9:9'] })).error).toContain('9:9')
    const bare = expectDefined(editor.graph.createNode('RECTANGLE', pageId, {}), 'bare')
    expect((await edit({ action: 'info', id: bare.id })).error).toContain('shows no picture')
    share(editor)
    expect((await edit({ action: 'new', width: 10, height: 10 })).error).toContain('shared')
  })
})

describe('read_pixels', () => {
  test('reads and paints a JPEG, and one undo brings its file back', async () => {
    const { editor, call, pageId } = setup()
    const surface = expectDefined(ck.MakeSurface(8, 8), 'surface')
    surface.getCanvas().clear(ck.Color(0, 0, 255, 1))
    const image = surface.makeImageSnapshot()
    const jpeg = expectDefined(image.encodeToBytes(ck.ImageFormat.JPEG, 100), 'JPEG')
    image.delete()
    surface.delete()
    const hash = storeImage(editor.graph, jpeg)
    const photo = editor.graph.createNode('RECTANGLE', pageId, {
      width: 8,
      height: 8,
      fills: [imageFill(hash)]
    })
    expect((await call('read_pixels', { id: photo.id })).see_through).toBe(0)
    await call('edit_pixels', { id: photo.id, action: 'fill', color: '#FF0000' })
    expect((await shownPixels(editor, photo.id)).colorAt(3, 3)).toEqual([255, 0, 0, 255])
    editor.undoAction()
    expect(editor.graph.getNode(photo.id)?.fills.at(0)?.imageHash).toBe(hash)
    expect(editor.graph.images.get(hash)).toEqual(jpeg)
  })

  test('writes a small area as hex colours and changes nothing', async () => {
    const { editor, call, id, original, hash } = setup()
    const read = await call('read_pixels', { id, x: 16, y: 0, width: 2, height: 1 })
    const [r, g, b] = original.colorAt(16, 0)
    const hex = [r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')
    expect(expectDefined(read.rows as string[], 'rows')[0].split(' ')[0]).toBe(
      `#${hex.toUpperCase()}`
    )
    expect(read).toMatchObject({ see_through: 0, area: { x: 16, y: 0, width: 2, height: 1 } })
    const whole = await call('read_pixels', { id })
    expect(whole.rows).toBeUndefined()
    expect(Number(whole.see_through)).toBeGreaterThan(0)
    expect(editor.undo.canUndo).toBe(false)
    expect(editor.graph.images.get(hash)).toBeDefined()
    expect(editor.graph.images.constructor).toBe(Map)
  })

  test('refuses an area outside the picture and nonsense', async () => {
    const { figma, id } = setup()
    const tool = getTool('read_pixels')
    const outside = await refused(async () => tool.execute(figma, { id, x: 500 }))
    expect(outside.error).toContain('outside')
    expect(() => tool.execute(figma, { id, width: Number.NaN })).toThrow('Invalid arguments')
  })
})
