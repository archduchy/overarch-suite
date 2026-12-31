import { afterAll, describe, expect, test } from 'bun:test'

import { closeEditors, shownHash } from '#core-tests/pixels/helpers'
import { maskedDocument, recipeIn, shownPixels } from '#core-tests/pixels/mask/helpers'
import { fromUint8Array, toUint8Array } from 'js-base64'

import { decodePNG, encodePNG, TileGrid } from '@open-pencil/pixels'
import { copyFills } from '@open-pencil/scene-graph/copy'
import {
  isClippedToBelow,
  recipeOf,
  recipeState,
  storedRecipeOf,
  withClipToBelow
} from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import { pictureStoreOf } from '#core/pixels/images'
import { showNewImage } from '#core/tools/image-target'

import { figmaFor, getTool, type Answer } from './helpers'

afterAll(closeEditors)

async function masked() {
  const made = await maskedDocument(64, 48, 32)
  const { editor, node } = made
  await made.session.close()
  const figma = figmaFor(editor)
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await editor.recordEditAsync({ label: name }, async () =>
      getTool(name).execute(figma, args)
    )
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- These tools answer objects.
    return result as Answer
  }
  return { ...made, id: node.id, figma, call }
}

describe('tools that are not for painting, on a picture with a mask', () => {
  test('a copy keeps the mask', async () => {
    const { editor, id, call } = await masked()
    const answer = await call('clone_nodes', { ids: [id] })
    const copy = expectDefined(
      [...editor.graph.getAllNodes()].find((node) => node.type === 'RECTANGLE' && node.id !== id),
      JSON.stringify(answer)
    )
    expect(recipeOf(copy)).toEqual(recipeIn(editor, id))
    expect(await shownPixels(editor, copy.id)).toEqual(await shownPixels(editor, id))
  })

  test('a new picture in its place lets go of the mask', async () => {
    const { editor, id, figma, call } = await masked()
    const before = recipeIn(editor, id)
    const picture = fromUint8Array(
      new Uint8Array(encodePNG(TileGrid.fromRgba(new Uint8ClampedArray(16).fill(255), 2, 2)))
    )
    await call('set_image_fill', { id, image_data: picture })
    const node = expectDefined(editor.graph.getNode(id), 'layer')
    expect(storedRecipeOf(node)).toBeNull()
    expect(recipeState(node, editor.graph.images)).toBe('none')
    editor.undoAction()
    expect(recipeIn(editor, id)).toEqual(before)
    // What generated pictures and stock photos are put in with.
    showNewImage(figma, expectDefined(figma.getNodeById(id), 'layer'), toUint8Array(picture))
    expect(storedRecipeOf(expectDefined(editor.graph.getNode(id), 'layer'))).toBeNull()
  })

  /** The masked picture as memory leaves it once it let go of it. */
  async function letGo() {
    const made = await masked()
    const { editor, id } = made
    const store = expectDefined(pictureStoreOf(editor.graph), 'painted pictures')
    const state = expectDefined(store.get(shownHash(editor, id)), 'state')
    state.png = null
    store.spill(state)
    return made
  }

  test('exports wait for a picture that is still worked out', async () => {
    const image = await letGo()
    const drawn = await image.call('export_image', { ids: [image.id] })
    const grid = await decodePNG(toUint8Array(String(drawn.base64)))
    expect(grid.colorAt(20, 5)[3]).toBeGreaterThan(0)
    const svg = await letGo()
    expect(String((await svg.call('export_svg', { ids: [svg.id] })).svg)).toContain(
      'data:image/png'
    )
    const [pdf, there] = [await letGo(), await masked()]
    const { byteLength } = await there.call('export_pdf', { ids: [there.id] })
    expect((await pdf.call('export_pdf', { ids: [pdf.id] })).byteLength).toBe(byteLength)
  })
})

describe('new layers beside clipped ones', () => {
  /** A base with a picture clipped to it. */
  async function clipped() {
    const made = await masked()
    const { editor, id, pageId } = made
    const top = editor.graph.createNode('RECTANGLE', pageId, {
      name: 'Clipped',
      width: 64,
      height: 48,
      fills: copyFills(expectDefined(editor.graph.getNode(id), 'base').fills),
      pluginData: withClipToBelow({ pluginData: [] }, true)
    }).id
    const order = () => editor.graph.getNode(pageId)?.childIds
    return { ...made, top, order }
  }

  test('a copy of the base goes above what is clipped to it', async () => {
    const { id, top, call, order } = await clipped()
    const copy = String((await call('edit_pixels', { id, action: 'copy_to_new_layer' })).id)
    expect(order()).toEqual([id, top, copy])
  })

  test('a copy of a clipped layer is clipped too', async () => {
    const { editor, id, top, call, order } = await clipped()
    const copy = String((await call('edit_pixels', { id: top, action: 'copy_to_new_layer' })).id)
    expect(order()).toEqual([id, top, copy])
    expect(isClippedToBelow(expectDefined(editor.graph.getNode(copy), 'copy'))).toBe(true)
  })

  test('layers turned into a picture leave the clipped ones on their base', async () => {
    const { id, top, call, order } = await clipped()
    const made = String((await call('edit_picture', { action: 'from_layers', ids: [id] })).id)
    expect(order()).toEqual([id, top, made])
  })
})
