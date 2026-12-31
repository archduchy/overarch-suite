import { afterAll, describe, expect, test } from 'bun:test'

import { solidFill } from '#core-tests/helpers/figma-api'
import {
  pixelsNamed,
  recipeIn,
  shownPixels as checkedPixels
} from '#core-tests/pixels/mask/helpers'

import { isClippedToBelow, recipeOf } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import { closeEditors, drawn, getTool, refuses, setup } from './helpers'

afterAll(closeEditors)

const RED = [255, 0, 0, 255] as const
const red = () => RED
const box = { action: 'rectangle', x: 0, y: 0, width: 10, height: 40 }

/** The alpha a layer shows at a place, after checking that it shows what its recipe makes. */
async function alphaAt(made: ReturnType<typeof drawn>, x: number, y: number) {
  const pixels = await checkedPixels(made.editor, made.id)
  return pixels[(y * 40 + x) * 4 + 3]
}

describe('layer_mask', () => {
  test('hides what is not selected, and gives it back', async () => {
    const made = drawn(40, 40, red)
    const { call, editor, id } = made
    await call('select_pixels', box)
    const answer = await call('layer_mask', { action: 'add' })
    expect(answer).toMatchObject({ start: 'selection', mask: { on: true, density: 1, feather: 0 } })
    expect(await alphaAt(made, 5, 5)).toBe(255)
    expect(await alphaAt(made, 20, 5)).toBe(0)
    expect((await pixelsNamed(editor, recipeIn(editor, id).source)).colorAt(20, 5)).toEqual([
      ...RED
    ])

    await call('layer_mask', { action: 'invert' })
    expect(await alphaAt(made, 5, 5)).toBe(0)
    expect(await alphaAt(made, 20, 5)).toBe(255)

    const set = await call('layer_mask', { action: 'set', density: 0.5 })
    expect(set.mask).toEqual({ on: true, density: 0.5, feather: 0 })
    expect(await alphaAt(made, 5, 5)).toBe(128)
    await call('layer_mask', { action: 'set', on: false })
    expect(await alphaAt(made, 5, 5)).toBe(255)

    await call('layer_mask', { action: 'remove' })
    expect(recipeOf(expectDefined(editor.graph.getNode(id), 'layer'))).toBeNull()
    expect(await alphaAt(made, 5, 5)).toBe(255)
    for (let i = 0; i < 4; i++) editor.undoAction()
    expect(await alphaAt(made, 20, 5)).toBe(0)
    expect(await alphaAt(made, 5, 5)).toBe(255)
  })

  test('works the mask in for good, one undo step', async () => {
    const made = drawn(40, 40, red)
    const { call, editor, id } = made
    await call('select_pixels', box)
    await call('layer_mask', { action: 'add' })
    await call('layer_mask', { action: 'apply' })
    expect(recipeOf(expectDefined(editor.graph.getNode(id), 'layer'))).toBeNull()
    expect(await alphaAt(made, 20, 5)).toBe(0)
    editor.undoAction()
    expect(recipeIn(editor, id).mask).toBeDefined()
    expect(await alphaAt(made, 20, 5)).toBe(0)
  })

  test('starts with all or nothing, and asks before it replaces a mask', async () => {
    const made = drawn(40, 40, red)
    const { call } = made
    expect(await call('layer_mask', { action: 'add' })).toMatchObject({ start: 'all' })
    expect(await alphaAt(made, 20, 5)).toBe(255)
    await refuses(made, 'layer_mask', { action: 'add' }, 'replace_mask')
    await call('layer_mask', { action: 'add', start: 'nothing', replace_mask: true })
    expect(await alphaAt(made, 20, 5)).toBe(0)
  })

  test('says what is missing', async () => {
    const { figma, id } = drawn(40, 40, red)
    for (const [args, why] of [
      [{ action: 'add', start: 'selection' }, 'select_pixels'],
      [{ action: 'set', density: 0.5 }, 'layer_mask with action "add"'],
      [{ action: 'invert' }, 'layer_mask with action "add"'],
      [{ action: 'apply' }, 'layer_mask with action "add"'],
      [{ action: 'remove' }, 'layer_mask with action "add"'],
      [
        {
          action: 'cut_out',
          inner: [
            [
              [1, 1],
              [2, 1],
              [2, 2]
            ]
          ]
        },
        'outer'
      ],
      [{ action: 'clip' }, 'no layer below']
    ] as const) {
      await refuses({ figma, id }, 'layer_mask', args, why)
    }
    await getTool('layer_mask').execute(figma, { id, action: 'add' })
    await refuses({ figma, id }, 'layer_mask', { action: 'set' }, 'density')
  })

  test('refuses while the person paints in that picture', async () => {
    const { editor, figma, id } = setup()
    const session = await editor.pictures.open(id)
    session.beginStroke({
      size: 4,
      hardness: 1,
      flow: 1,
      spacing: 0.1,
      opacity: 1,
      color: [0, 0, 0]
    })
    await refuses({ figma, id }, 'layer_mask', { action: 'add' }, 'painting')
    expect(recipeOf(expectDefined(editor.graph.getNode(id), 'layer'))).toBeNull()
  })

  test('clips any layer to the one below, and frees it', async () => {
    const { call, editor, id, frameId, look } = drawn(40, 40, red)
    const top = editor.graph.createNode('ELLIPSE', frameId, {
      name: 'Shade',
      x: 40,
      y: 30,
      width: 60,
      height: 60,
      fills: [solidFill({ r: 0, g: 0, b: 1, a: 1 })]
    }).id
    const whole = await look()
    expect(await call('layer_mask', { id: top, action: 'info' })).toMatchObject({
      clipped_to: null
    })
    expect(await call('layer_mask', { id: top, action: 'clip' })).toMatchObject({
      clipped_to: { id, name: 'Cut' }
    })
    const clipped = await look()
    const [inside, outside] = [(60 * 200 + 50) * 4, (60 * 200 + 80) * 4]
    expect([...clipped.subarray(inside, inside + 4)]).toEqual([0, 0, 255, 255])
    expect([whole[outside + 3], clipped[outside + 3]]).toEqual([255, 0])
    await call('layer_mask', { id: top, action: 'unclip' })
    expect(isClippedToBelow(expectDefined(editor.graph.getNode(top), 'top'))).toBe(false)
    expect(await look()).toEqual(whole)
  })
})

describe('layer_mask cut_out', () => {
  const square = (at: number, to: number) => [
    [at, at],
    [to, at],
    [to, to],
    [at, to]
  ]
  const lines = { inner: [square(14, 26)], outer: [square(6, 34)] }
  /** A red square on green, mixed over the pixels from 8 to 12 on its left side. */
  const share = (x: number, y: number) => {
    if (y < 10 || y >= 30 || x >= 30) return 0
    return Math.min(1, Math.max(0, (x - 8) / 4))
  }
  const mixed = (x: number, y: number) => {
    const part = share(x, y)
    return [Math.round(255 * part), Math.round(255 * (1 - part)), 0, 255] as const
  }

  test('finds how much of each pixel is the object, and frees its colour', async () => {
    const made = drawn(40, 40, mixed)
    const { call, editor, id } = made
    await call('layer_mask', { action: 'cut_out', ...lines })
    expect(await alphaAt(made, 20, 20)).toBe(255)
    expect(await alphaAt(made, 2, 20)).toBe(0)
    expect(Math.abs((await alphaAt(made, 10, 20)) - 128)).toBeLessThan(12)
    const [r, g] = (await pixelsNamed(editor, recipeIn(editor, id).source)).colorAt(10, 20)
    expect(r).toBeGreaterThan(240)
    expect(g).toBeLessThan(15)
  })

  test('a second time finds the same, as it does not start from freed colours', async () => {
    const made = drawn(40, 40, mixed)
    await made.call('layer_mask', { action: 'cut_out', ...lines })
    const first = await checkedPixels(made.editor, made.id)
    await made.call('layer_mask', { action: 'cut_out', ...lines, replace_mask: true })
    expect(await checkedPixels(made.editor, made.id)).toEqual(first)
    await made.call('layer_mask', { action: 'remove' })
    const own = await checkedPixels(made.editor, made.id)
    expect([...own.subarray((20 * 40 + 10) * 4, (20 * 40 + 11) * 4)]).toEqual([...mixed(10, 20)])
  })

  test('never joins the mask there is: it replaces it, and looks at the whole picture', async () => {
    const plain = drawn(40, 40, mixed)
    await plain.call('layer_mask', { action: 'cut_out', ...lines })
    const made = drawn(40, 40, mixed)
    await made.call('select_pixels', box)
    await made.call('layer_mask', { action: 'add' })
    await made.call('layer_mask', { action: 'set', feather: 3 })
    const args = { id: made.id, action: 'cut_out', ...lines }
    await refuses(made, 'layer_mask', args, 'replace_mask')
    await made.call('layer_mask', { ...args, replace_mask: true })
    expect(await checkedPixels(made.editor, made.id)).toEqual(
      await checkedPixels(plain.editor, plain.id)
    )
    expect(recipeIn(made.editor, made.id).mask).toMatchObject({ feather: 0, density: 1, on: true })
  })
})
