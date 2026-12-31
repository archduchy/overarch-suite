import { afterAll, describe, expect, test } from 'bun:test'

import { closeEditors, savedAndReopened, shownHash } from '#core-tests/pixels/helpers'
import {
  maskedDocument,
  pixelsNamed,
  recipeIn,
  shownPixels as checkedPixels
} from '#core-tests/pixels/mask/helpers'

import { recipeOf, recipeState } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import { getTool, figmaFor, rgba, type Answer } from './helpers'

afterAll(closeEditors)

type Open = 'closed' | 'source' | 'mask'

/** A layer 64 x 48 whose left half shows, opened for painting as `open` says. */
async function masked(open: Open = 'closed') {
  const made = await maskedDocument(64, 48, 32)
  const { editor, node } = made
  const figma = figmaFor(editor)
  if (open === 'closed') await made.session.close()
  if (open === 'mask') await editor.pictures.open(node.id, 'mask')
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await editor.recordEditAsync({ label: name }, async () =>
      getTool(name).execute(figma, { id: node.id, ...args })
    )
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Every pixel tool answers an object.
    return result as Answer
  }
  return { ...made, id: node.id, figma, call }
}

const WAYS: Open[] = ['closed', 'source', 'mask']
const box = { action: 'rectangle', x: 20, y: 10, width: 24, height: 20 }

describe('changing a picture that has a mask', () => {
  const edits: [string, Record<string, unknown>][] = [
    ['paint', { action: 'bucket', at: { x: 25, y: 12 }, color: '#00FF00', contiguous: false }],
    [
      'paint',
      {
        action: 'stroke',
        color: '#00FF00',
        strokes: [
          {
            points: [
              [4, 20],
              [60, 20]
            ]
          }
        ]
      }
    ],
    ['edit_pixels', { action: 'fill', color: '#123456' }],
    ['edit_pixels', { action: 'delete' }],
    ['edit_pixels', { action: 'move', dx: 5, dy: 3 }]
  ]
  test.each(WAYS.flatMap((open) => edits.map((edit) => [open, ...edit] as const)))(
    'open: %s, %s %o keeps the mask and paints under it',
    async (open, tool, args) => {
      const { editor, id, call } = await masked(open)
      const before = recipeIn(editor, id)
      const shown = await checkedPixels(editor, id)
      await call('select_pixels', box)
      expect((await call(tool, args)).changed).toBe(true)

      const after = recipeIn(editor, id)
      expect(after.mask).toEqual(before.mask)
      expect(after.source).not.toBe(before.source)
      expect(after.original).toBe(before.original)
      // Throws unless the layer shows exactly what its recipe makes.
      expect(await checkedPixels(editor, id)).not.toEqual(shown)

      editor.undoAction()
      expect(recipeIn(editor, id)).toEqual(before)
      expect(await checkedPixels(editor, id)).toEqual(shown)
    }
  )

  test.each(WAYS)('open: %s, a fill reaches the hidden pixels too', async (open) => {
    const { editor, id, call } = await masked(open)
    await call('edit_pixels', { action: 'fill', color: '#123456' })
    const source = await pixelsNamed(editor, recipeIn(editor, id).source)
    expect(source.colorAt(60, 20)).toEqual([0x12, 0x34, 0x56, 255])
    const layer = await pixelsNamed(editor, shownHash(editor, id))
    expect(layer.colorAt(5, 20)).toEqual([0x12, 0x34, 0x56, 255])
    expect(layer.colorAt(60, 20)[3]).toBe(0)
  })

  test('is saved with its mask', async () => {
    const { editor, id, call } = await masked()
    await call('edit_pixels', { action: 'fill', color: '#123456' })
    const { graph } = await savedAndReopened(editor)
    const node = expectDefined(
      [...graph.getAllNodes()].find((found) => found.name === 'Photo'),
      'saved layer'
    )
    expect(recipeState(node, graph.images)).toBe('fits')
    expect(recipeOf(node)?.mask).toMatchObject({ on: true, density: 1 })
    expect(recipeIn(editor, id).mask).toBeDefined()
  })
})

describe('reading a picture that has a mask', () => {
  test.each(WAYS)(
    'open: %s, read_pixels tells what shows, the picture and the mask',
    async (open) => {
      const { call, original } = await masked(open)
      const at = { x: 40, y: 20, width: 1, height: 1 }
      expect(original.colorAt(40, 20)[3]).toBe(128)
      expect(await call('read_pixels', at)).toMatchObject({ see_through: 1 })
      expect(await call('read_pixels', { ...at, part: 'picture' })).toMatchObject({
        average_alpha: 128
      })
      expect(await call('read_pixels', { ...at, part: 'mask' })).toMatchObject({
        rows: ['#000000']
      })
    }
  )

  test.each(WAYS)('open: %s, a wand looks at the picture, not at the mask', async (open) => {
    const { call } = await masked(open)
    await call('edit_pixels', { action: 'fill', color: '#123456' })
    const answer = await call('select_pixels', { action: 'wand', at: { x: 2, y: 2 }, tolerance: 0 })
    expect(answer.selected_pixels).toBe(64 * 48)
  })

  test.each(WAYS)('open: %s, a copy to a new layer has what shows', async (open) => {
    const { editor, id, call } = await masked(open)
    const shown = await checkedPixels(editor, id)
    await call('select_pixels', { action: 'none' })
    const copy = String((await call('edit_pixels', { action: 'copy_to_new_layer' })).id)
    expect(recipeOf(expectDefined(editor.graph.getNode(copy), 'copy'))).toBeNull()
    const pixels = await pixelsNamed(editor, shownHash(editor, copy))
    for (let x = 0; x < 64; x++) {
      expect(pixels.colorAt(x, 20)[3]).toBe(shown[(20 * 64 + x) * 4 + 3])
    }
    expect(rgba(pixels)).toHaveLength(shown.length)
  })
})
