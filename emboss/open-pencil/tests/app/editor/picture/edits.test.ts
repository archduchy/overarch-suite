import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { effectScope } from 'vue'

import { pictureMatrix } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'
import { ANIMATED_GIF } from '@open-pencil/test-support/media'
import { messageStores } from '@open-pencil/vue/i18n'

import { applyCrop, openCrop } from '@/app/editor/picture/crop/open'
import { useCrop } from '@/app/editor/picture/crop/use-crop'
import { bringBackOriginals, replacePicture, showPicture } from '@/app/editor/picture/edits'
import { readPictureFile } from '@/app/editor/picture/file'
import { pictureState } from '@/app/editor/picture/state'

import {
  addPicture,
  createEditorStore,
  look,
  pictureAt,
  png,
  steps,
  toasts,
  type EditorStore
} from '#tests/helpers/picture/document'
import { clearToasts } from '#tests/helpers/toasts'

const messages = messageStores.picture.get()
let store: EditorStore
beforeEach(() => {
  clearToasts()
  store = createEditorStore()
})
afterEach(clearToasts)

/** The picture with its background gone, as a removal leaves it. */
function cut(id: string, tail = 2) {
  const picture = pictureAt(store, id)
  showPicture(store, picture, store.storeImage(png(tail)), picture.hash, 'Remove background')
}

describe('cropping', () => {
  test('is one undo step, and the original comes back with the same crop', () => {
    const id = addPicture(store)
    const before = look(store, id)
    cut(id)
    applyCrop(store, pictureAt(store, id), { x: 50, y: 0, width: 100, height: 150 })
    const cropped = look(store, id)
    expect(cropped).toMatchObject({ x: 50, width: 100, height: 150 })
    expect(cropped.fills[0].imageScaleMode).toBe('CROP')
    expect(pictureAt(store, id).original).toBe(before.fills[0].imageHash ?? null)
    expect(steps(store)).toBe(2)

    bringBackOriginals(store, [pictureAt(store, id)])
    const back = look(store, id)
    expect(back.fills[0]).toEqual({
      ...cropped.fills[0],
      imageHash: before.fills[0].imageHash
    })
    expect(back.pluginData).toEqual([])
    for (let left = 3; left > 0; left--) store.undoAction()
    expect(look(store, id)).toEqual(before)
  })

  test('works on a layer in auto layout, which makes room for the new size', () => {
    const row = store.graph.createNode('FRAME', store.state.currentPageId, {
      layoutMode: 'HORIZONTAL',
      itemSpacing: 10,
      width: 500,
      height: 200
    }).id
    const [first, second] = [addPicture(store, png(1), {}, row), addPicture(store, png(3), {}, row)]
    applyCrop(store, pictureAt(store, first), { x: 0, y: 0, width: 80, height: 150 })
    expect(look(store, first)).toMatchObject({ x: 0, width: 80 })
    expect(look(store, second).x).toBe(90)
    expect(steps(store)).toBe(1)
  })

  test('puts a picture right that was stretched with its layer, as one undo step', () => {
    const id = addPicture(store)
    applyCrop(store, pictureAt(store, id), { x: 0, y: 0, width: 100, height: 100 })
    store.updateNodeWithUndo(id, { width: 200 }, 'Resize')
    const stretched = look(store, id)
    pictureState(store).cropping = id
    const crop = expectDefined(
      effectScope().run(() => useCrop(store)),
      'crop'
    )
    expect(crop.stretched.value).toBe(true)
    crop.unstretch()
    expect(crop.stretched.value).toBe(false)
    crop.apply()

    const { node, fill } = pictureAt(store, id)
    expect(look(store, id)).toMatchObject({ x: 0, y: 0, width: 200, height: 100 })
    const [m00, , , , m11] = pictureMatrix(fill, node, { width: 400, height: 300 })
    expect(m00).toBeCloseTo(m11, 6)
    store.undoAction()
    expect(look(store, id)).toEqual(stretched)
  })

  test('opens on one free picture only, and says why not on others', () => {
    const [id, other] = [addPicture(store), addPicture(store, png(3))]
    const locked = addPicture(store, png(5), { locked: true })
    const said = (...ids: string[]) => {
      clearToasts()
      openCrop(
        store,
        ids.map((each) => pictureAt(store, each))
      )
      return toasts()
    }
    expect(said(id, other)).toEqual([messages.chooseOne])
    expect(said(locked)).toEqual([messages.locked])
    expect(said()).toEqual([messages.noPicture])
    expect(pictureState(store).cropping).toBeNull()
    expect(said(id)).toEqual([])
    expect(pictureState(store).cropping).toBe(id)
    store.setReadOnly(true)
    expect(said(id)).toEqual([messages.viewOnly])
  })
})

describe('replacing', () => {
  test('is one undo step, keeps the look, and lets go of the crop and the original', () => {
    const id = addPicture(store)
    cut(id)
    applyCrop(store, pictureAt(store, id), { x: 50, y: 0, width: 100, height: 150 })
    const before = look(store, id)
    replacePicture(store, pictureAt(store, id), png(7))
    const after = look(store, id)
    expect(store.graph.images.get(pictureAt(store, id).hash)).toEqual(png(7))
    expect(pictureAt(store, id).original).toBeNull()
    expect(after.fills[0].imageScaleMode).toBe('FILL')
    expect(after).toMatchObject({ width: 100, height: 150 })
    expect(steps(store)).toBe(3)
    store.undoAction()
    expect(look(store, id)).toEqual(before)
  })

  test('takes a GIF, and says why it does not take a drawing or another file', async () => {
    const file = (name: string, type: string, bytes: Uint8Array<ArrayBuffer>) =>
      readPictureFile(new File([bytes], name, { type }))
    const gif = await file('a.gif', 'image/gif', ANIMATED_GIF.slice())
    expect(gif).toEqual(ANIMATED_GIF)
    expect(toasts()).toEqual([])
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')
    expect(await file('a.svg', 'image/svg+xml', svg)).toBeNull()
    expect(toasts()).toEqual([messages.notPictureSVG])
    clearToasts()
    expect(await file('a.png', 'image/png', new Uint8Array([1, 2, 3]))).toBeNull()
    expect(toasts()).toEqual([messages.notPicture])
  })
})
