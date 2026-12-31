import { afterAll, describe, expect, test } from 'bun:test'

import { pixelsNamed, recipeIn, shownPixels } from '#core-tests/pixels/mask/helpers'

import type { SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { closeEditors, difference, drawn, refuses } from './helpers'

afterAll(closeEditors)

/** A red disc of radius 12 in the middle of 40 x 40 pixels. */
const inDisc = (x: number, y: number) => Math.hypot(x - 19.5, y - 19.5) < 12
const onGreen = (x: number, y: number) =>
  inDisc(x, y) ? ([220, 30, 30, 255] as const) : ([30, 200, 40, 255] as const)
const discSize = Array.from({ length: 1600 }).filter((_, i) => inDisc(i % 40, (i / 40) | 0)).length

describe('select_pixels', () => {
  test('quick finds the object the brush touches, and no more', async () => {
    const { call, editor, id } = drawn(40, 40, onGreen)
    const quick = {
      action: 'quick',
      points: [
        [17, 20],
        [22, 20]
      ],
      size: 6
    }
    const answer = await call('select_pixels', quick)
    expect(Math.abs(Number(answer.selected_pixels) - discSize)).toBeLessThan(discSize * 0.2)
    const less = await call('select_pixels', { ...quick, combine: 'subtract' })
    // A soft rim stays, the object itself is out.
    expect(Number(less.selected_pixels)).toBeLessThan(Number(answer.selected_pixels) / 2)
    await call('edit_pixels', { action: 'delete' })
    expect((await shownPixels(editor, id))[(20 * 40 + 20) * 4 + 3]).toBe(255)
  })

  test('quick refuses a way too long to go in one call', async () => {
    const { figma, id } = drawn(40, 40, onGreen)
    const points = Array.from({ length: 20 }, (_, i) => (i % 2 ? [90_000, 90_000] : [0, 0]))
    await refuses({ figma, id }, 'select_pixels', { action: 'quick', points, size: 1 }, 'too far')
  })

  test('refine changes the edge of what is selected', async () => {
    const { call, figma, id } = drawn(40, 40, onGreen)
    await call('select_pixels', { action: 'rectangle', x: 10, y: 10, width: 20, height: 20 })
    const wider = await call('select_pixels', { action: 'refine', shift: 3 })
    expect(wider.bounds).toEqual({ x: 7, y: 7, width: 26, height: 26 })
    const soft = await call('select_pixels', { action: 'refine', feather: 2 })
    expect(Number(soft.selected_pixels)).toBeGreaterThan(Number(wider.selected_pixels))
    await refuses({ figma, id }, 'select_pixels', { action: 'refine' }, 'smooth')
    await refuses(
      { figma, id },
      'select_pixels',
      { action: 'polygon', points: [[1, 1]] },
      'at least 3'
    )
  })
})

describe('edit_pixels for cut-outs', () => {
  /** The disc cut out, with a green line of two pixels left along its edge. */
  const fringed = (x: number, y: number) => {
    const far = Math.hypot(x - 19.5, y - 19.5)
    if (far >= 12) return [0, 0, 0, 0] as const
    return far >= 10 ? ([30, 200, 40, 255] as const) : ([220, 30, 30, 255] as const)
  }

  test('remove_fringe takes the wrong colour off the edge', async () => {
    const { call, editor, id } = drawn(40, 40, fringed)
    // A selected place is no reason to leave the rest of the edge as it is.
    await call('select_pixels', { action: 'rectangle', x: 0, y: 0, width: 5, height: 5 })
    const answer = await call('edit_pixels', { action: 'remove_fringe', edge: 3 })
    expect(answer).toMatchObject({ changed: true, within_selection: false })
    const pixels = await shownPixels(editor, id)
    for (let i = 0; i < 1600; i++) {
      const [r, g, b, a] = pixels.subarray(i * 4, i * 4 + 4)
      if (inDisc(i % 40, Math.floor(i / 40))) expect([r, g, b, a]).toEqual([220, 30, 30, 255])
      else expect(a).toBe(0)
    }
  })

  test('remove_fringe sees the edge a mask makes, and keeps the mask', async () => {
    const { call, editor, id } = drawn(40, 40, (x) =>
      x < 20 ? [220, 30, 30, 255] : [30, 200, 40, 255]
    )
    await call('select_pixels', { action: 'rectangle', x: 0, y: 0, width: 22, height: 40 })
    await call('layer_mask', { action: 'add' })
    const { mask } = recipeIn(editor, id)
    await call('edit_pixels', { action: 'remove_fringe', edge: 4 })
    expect(recipeIn(editor, id).mask).toEqual(mask)
    const pixels = await shownPixels(editor, id)
    expect([...pixels.subarray((20 * 40 + 21) * 4, (20 * 40 + 22) * 4)]).toEqual([220, 30, 30, 255])
  })

  test('remove_background_color makes a colour see-through', async () => {
    const { call, editor, id } = drawn(40, 40, (x) =>
      x < 20 ? [255, 255, 255, 255] : [0, 0, 0, 255]
    )
    await call('select_pixels', { action: 'rectangle', x: 0, y: 0, width: 40, height: 20 })
    await call('edit_pixels', { action: 'remove_background_color', color: '#FFFFFF' })
    const grid = await pixelsNamed(
      editor,
      expectDefined(editor.graph.getNode(id)?.fills[0].imageHash, 'picture')
    )
    expect(grid.colorAt(5, 5)[3]).toBe(0)
    expect(grid.colorAt(30, 5)).toEqual([0, 0, 0, 255])
    expect(grid.colorAt(5, 30)).toEqual([255, 255, 255, 255])
  })

  test('remove_background_color takes white out of a soft edge', async () => {
    // Black that covers half of a pixel, mixed with white before it got its alpha.
    const { call, editor, id, figma } = drawn(40, 40, () => [127, 127, 127, 128])
    await call('edit_pixels', {
      action: 'remove_background_color',
      color: '#FFF',
      from: 'soft_edges'
    })
    const pixels = await shownPixels(editor, id)
    expect([...pixels.subarray(0, 4)]).toEqual([0, 0, 0, 128])
    await call('layer_mask', { action: 'add' })
    const args = { id, action: 'remove_background_color', color: '#FFF', from: 'soft_edges' }
    await refuses({ figma, id }, 'edit_pixels', args, 'remove_fringe')
  })

  const disc = (x: number, y: number) =>
    inDisc(x, y - 4) ? ([x * 6, y * 5, 90, 255] as const) : ([0, 0, 0, 0] as const)
  const layers: [string, Partial<SceneNode>][] = [
    ['as it is', {}],
    ['turned and mirrored', { rotation: 90, flipX: true, x: 120, y: 60 }],
    ['larger', { width: 80, height: 96 }]
  ]
  test.each(layers)('trim cuts off the empty rest and moves nothing: %s', async (_, layer) => {
    const { call, editor, id, look } = drawn(40, 48, disc, layer)
    const before = await look()
    const answer = await call('edit_pixels', { action: 'trim' })
    expect(answer).toMatchObject({ changed: true, picture: { width: 24, height: 24 } })
    const node = expectDefined(editor.graph.getNode(id), 'layer')
    const scale = (layer.width ?? 40) / 40
    expect([node.width, node.height]).toEqual([24 * scale, 24 * scale])
    expect(difference(await look(), before).most).toBeLessThanOrEqual(1)
    editor.undoAction()
    expect(await look()).toEqual(before)
  })

  test('trim cuts the mask too, and keeps what it hides inside', async () => {
    const { call, editor, id, look } = drawn(40, 40, onGreen)
    await call('select_pixels', { action: 'rectangle', x: 8, y: 4, width: 20, height: 30 })
    await call('layer_mask', { action: 'add' })
    await call('layer_mask', { action: 'set', density: 1, feather: 0 })
    const before = await look()
    const answer = await call('edit_pixels', { action: 'trim', margin: 2 })
    expect(answer).toMatchObject({
      picture: { width: 24, height: 34 },
      cut_off: { left: 6, top: 2 }
    })
    expect((await shownPixels(editor, id)).length).toBe(24 * 34 * 4)
    expect(difference(await look(), before).most).toBeLessThanOrEqual(1)
    await call('layer_mask', { action: 'set', on: false })
    expect((await shownPixels(editor, id))[3]).toBe(255)
  })

  test('trim cuts off a colour, and leaves an empty picture alone', async () => {
    const { call } = drawn(40, 40, onGreen)
    const answer = await call('edit_pixels', { action: 'trim', color: '#1EC828', tolerance: 5 })
    expect(answer).toMatchObject({ picture: { width: 24, height: 24 } })
    const again = await call('edit_pixels', { action: 'trim', color: '#1EC828', tolerance: 5 })
    expect(again).toMatchObject({ changed: false })
    const empty = drawn(40, 40, () => [0, 0, 0, 0])
    await refuses(empty, 'edit_pixels', { action: 'trim' }, 'Nothing')
  })
})
