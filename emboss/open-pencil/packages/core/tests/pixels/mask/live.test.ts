import { afterAll, describe, expect, test } from 'bun:test'

import {
  TileGrid,
  applyEdit,
  applyLayerMask,
  layerMask,
  type MaskSettings
} from '@open-pencil/pixels'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { Editor } from '#core/editor'
import type { PictureSession, StrokeOptions } from '#core/pixels'
import { pictureStoreOf } from '#core/pixels/images'
import { greyEdit, maskOfPicture } from '#core/pixels/recipe/parts'
import { Session } from '#core/pixels/session'

import { closeEditors, openEditor, RED, rgbaOf, savedAndReopened, shownHash } from '../helpers'
import { startWorkers, stopWorkers } from '../workers'
import { maskedDocument, pixelsNamed, recipeIn } from './helpers'

afterAll(closeEditors)
afterAll(stopWorkers)

const BIG: StrokeOptions = { ...RED, size: 300, hardness: 0.5, opacity: 0.8 }
const nothing = () => new Set<number>()

/** The level of the open picture that a frame draws, once frames had the time for all of it. */
function drawn(session: PictureSession | null, level = 0): TileGrid {
  if (!(session instanceof Session)) throw new Error('No picture is open.')
  const { live } = session
  let before = -1
  for (let i = 0; i < 400; i++) {
    live.settle(level, nothing)
    const now = Bun.hash(rgbaOf(levelOf(session, level)))
    if (Number(now) === before && i > 20) break
    before = Number(now)
  }
  return levelOf(session, level)
}

function levelOf({ live, width, height }: Session, level: number): TileGrid {
  const grid = new TileGrid(Math.max(1, width >> level), Math.max(1, height >> level))
  grid.tiles = new Map(live.levels.level(level))
  return grid
}

/** What `session` shows once it is worked out, by the engine alone. */
async function expected(
  editor: Editor,
  id: string,
  { source, mask }: { source?: TileGrid; mask?: TileGrid },
  settings: Partial<MaskSettings> = {}
): Promise<TileGrid> {
  const recipe = recipeIn(editor, id)
  const pixels = (source ?? (await pixelsNamed(editor, recipe.source))).clone()
  const grey = mask ?? (await pixelsNamed(editor, expectDefined(recipe.mask, 'mask').image))
  // A stroke in progress leaves colours a mask is not stored with.
  const { after } = greyEdit({ before: new Map(), after: new Map(grey.tiles) })
  const opaque = new TileGrid(grey.width, grey.height)
  for (const [key, tile] of after) if (tile) opaque.tiles.set(key, tile)
  const layer = layerMask(maskOfPicture(opaque), settings)
  applyEdit(pixels, applyLayerMask(pixels, layer), 'redo')
  return pixels
}

/** How far two pictures are apart at most in how much they let through, of 255. */
function alphaApart(a: TileGrid, b: TileGrid): number {
  const [x, y] = [rgbaOf(a), rgbaOf(b)]
  let most = 0
  for (let i = 3; i < x.length; i += 4) most = Math.max(most, Math.abs(x[i] - y[i]))
  return most
}

function visible(grid: TileGrid): Uint8Array {
  const rgba = rgbaOf(grid)
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i + 3] === 0) rgba.fill(0, i, i + 4)
  return rgba
}

describe('what is on screen while a masked layer is painted', () => {
  for (const part of ['source', 'mask'] as const) {
    test(`is the finished picture, painting on its ${part}`, async () => {
      const { editor, node } = await maskedDocument(700, 600, 350)
      const session = await editor.pictures.open(node.id, part)
      const stroke = session.beginStroke({ ...RED, size: 40, color: [200, 200, 200] })
      stroke.add([{ x: 100, y: 100, pressure: 1 }])
      drawn(session)
      stroke.add([
        { x: 500, y: 300, pressure: 1 },
        { x: 600, y: 560, pressure: 1 }
      ])
      const during = drawn(session)
      expect(visible(during)).toEqual(
        visible(await expected(editor, node.id, { [part]: session.grid }))
      )
      stroke.end()
      expect(visible(drawn(session))).toEqual(visible(await expected(editor, node.id, {})))
      const next = session.beginStroke(RED)
      next.add([{ x: 300, y: 300, pressure: 1 }])
      const before = visible(await expected(editor, node.id, {}))
      expect(visible(drawn(session))).not.toEqual(before)
      next.cancel()
      expect(visible(drawn(session))).toEqual(before)
    })

    test(`is the finished picture with a big brush on its ${part}, drawn by workers`, async () => {
      const { editor, node } = await maskedDocument(1400, 1200, 700)
      editor.pictures.useWorkers(startWorkers(2))
      const session = await editor.pictures.open(node.id, part)
      const stroke = session.beginStroke({ ...BIG, color: [90, 90, 90] })
      stroke.add([
        { x: 300, y: 300, pressure: 1 },
        { x: 900, y: 700, pressure: 1 }
      ])
      const small = visible(drawn(session, 1))
      stroke.end()
      await session.rest()
      const shown = drawn(session, 1)
      const after = visible(shown)
      // The brush is drawn on the smaller copy itself, so its edge may be a shade off.
      let most = 0
      for (let i = 3; i < after.length; i += 4) most = Math.max(most, Math.abs(after[i] - small[i]))
      expect(most).toBeLessThan(12)
      expect(visible(drawn(session))).toEqual(visible(await expected(editor, node.id, {})))
    })
  }

  test('follows the sliders of the mask, and goes back when nothing is set', async () => {
    const { editor, node, session } = await maskedDocument(700, 600, 350)
    const before = rgbaOf(drawn(session))
    session.previewMask({ on: true, density: 0.4, feather: 0 })
    expect(visible(drawn(session))).toEqual(
      visible(await expected(editor, node.id, {}, { density: 0.4 }))
    )
    session.previewMask({ on: false, density: 0.4, feather: 0 })
    expect(rgbaOf(drawn(session))).toEqual(rgbaOf(session.grid))
    for (const [feather, off] of [
      [5, 1],
      [30, 6],
      [120, 6]
    ]) {
      session.previewMask({ on: true, density: 1, feather })
      const soft = await expected(editor, node.id, {}, { feather })
      expect(alphaApart(drawn(session), soft), `feather ${feather}`).toBeLessThanOrEqual(off)
    }
    expect(editor.undo.stacks.undo.at(-1)?.label).toBe('Deselect')
    session.previewMask(null)
    expect(rgbaOf(drawn(session))).toEqual(before)
  })

  test('is the finished picture in a layer opened from a file, soft edge and all', async () => {
    const { editor, session } = await maskedDocument(700, 600, 350)
    await session.recipes.setMask('Feather', { feather: 30 })
    const { graph } = await savedAndReopened(editor)
    const after = openEditor({ graph })
    const layer = expectDefined([...graph.getAllNodes()].find(({ name }) => name === 'Photo'))
    const opened = await after.pictures.open(layer.id)
    const soft = visible(await expected(after, layer.id, {}, { feather: 30 }))
    for (let i = 0; i < 100 && !Bun.deepEquals(visible(drawn(opened)), soft); i++) {
      // oxlint-disable-next-line no-await-in-loop -- it is worked out meanwhile
      await Bun.sleep(10)
    }
    expect(visible(drawn(opened))).toEqual(soft)
  })

  test('stays right when a soft mask is painted on', async () => {
    const { editor, node } = await maskedDocument(700, 600, 350)
    const session = await editor.pictures.open(node.id, 'mask')
    await session.recipes.setMask('Feather', { feather: 10 })
    drawn(session)
    const stroke = session.beginStroke({ ...RED, size: 60, erase: true })
    stroke.add([{ x: 200, y: 250, pressure: 1 }])
    drawn(session)
    stroke.add([{ x: 300, y: 400, pressure: 1 }])
    // A frame draws what the pen left since the last one.
    const during = drawn(session)
    const soft = await expected(editor, node.id, { mask: session.grid }, { feather: 10 })
    expect(alphaApart(during, soft)).toBeLessThanOrEqual(3)
    stroke.end()
    await session.rest()
    expect(alphaApart(drawn(session), soft)).toBeLessThanOrEqual(3)
  })

  test('is finished after the picture was closed before it was worked out', async () => {
    const { editor, node, session } = await maskedDocument(700, 600, 350)
    await session.recipes.setMask('Feather', { feather: 30 })
    await session.close()
    expect(editor.pictures.session).toBeNull()
    const soft = visible(await expected(editor, node.id, {}, { feather: 30 }))
    expect(await editor.pictures.finished(20_000)).toBe(true)
    const shown = expectDefined(pictureStoreOf(editor.graph)?.get(shownHash(editor, node.id))?.grid)
    expect(visible(shown)).toEqual(soft)
  })
})
