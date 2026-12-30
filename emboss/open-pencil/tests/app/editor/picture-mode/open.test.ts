import { afterEach, describe, expect, test } from 'bun:test'

import { encodePNG, TileGrid } from '@open-pencil/pixels'
import { UNMOVED } from '@open-pencil/vue/canvas/picture'

import { copyToLayer } from '@/app/editor/picture-mode/actions'
import { openOnDoubleClick } from '@/app/editor/picture-mode/entry'
import { createEmptyPicture } from '@/app/editor/picture-mode/new'
import { leavePicture, openPicture, openSelectedPicture } from '@/app/editor/picture-mode/open'
import { pictureSettings } from '@/app/editor/picture-mode/settings'
import { pictureMode } from '@/app/editor/picture-mode/state'
import {
  commitTransform,
  placeTransform,
  startTransform
} from '@/app/editor/picture-mode/transform'
import { createPictureAdjuster } from '@/app/editor/picture/adjust'
import { applyCrop } from '@/app/editor/picture/crop/open'
import { replacePicture } from '@/app/editor/picture/edits'
import { selectedPictures } from '@/app/editor/picture/shown'

import {
  BLUE,
  CLEAR,
  drag,
  labels,
  openHalves,
  RED,
  settled,
  SIZE,
  withPicture
} from '#tests/helpers/picture-mode/session'
import { toasts } from '#tests/helpers/picture/document'
import { clearToasts } from '#tests/helpers/toasts'

afterEach(clearToasts)

describe('opening a picture', () => {
  test('selects the layer and closes again without a step', async () => {
    const { store, id } = withPicture()
    expect(await openPicture(store, id)).toBe(true)
    expect(pictureMode(store).session?.nodeId).toBe(id)
    expect([...store.state.selectedIds]).toEqual([id])
    await leavePicture(store)
    expect(pictureMode(store).session).toBeNull()
    expect(store.pictures.session).toBeNull()
    expect(store.undo.canUndo).toBe(false)
  })

  test('says why when it cannot be opened, and opens nothing', async () => {
    const { store, id } = withPicture()
    store.graph.updateNode(id, { locked: true })
    expect(await openPicture(store, id)).toBe(false)
    expect(pictureMode(store).session).toBeNull()
    expect(toasts()).toHaveLength(1)
    clearToasts()
    const plain = store.graph.createNode('RECTANGLE', store.state.currentPageId, { name: 'Box' })
    store.select([plain.id])
    expect(await openSelectedPicture(store)).toBe(false)
    expect(toasts()).toEqual(['Select one picture first.'])
  })

  test('a double click opens pictures and nothing else', async () => {
    const { store, id } = withPicture()
    const frame = store.graph.createNode('FRAME', store.state.currentPageId, {
      fills: store.graph.getNode(id)?.fills ?? []
    })
    openOnDoubleClick(store, frame)
    await Bun.sleep(20)
    expect(pictureMode(store).session).toBeNull()
    const picture = store.graph.getNode(id)
    if (picture) openOnDoubleClick(store, picture)
    for (let turn = 0; turn < 200 && !pictureMode(store).session; turn++) await Bun.sleep(5)
    expect(pictureMode(store).session?.nodeId).toBe(id)
  })
})

describe('leaving a picture', () => {
  test('happens when another layer is picked, not when nothing is', async () => {
    const { store, mode } = await openHalves()
    const other = store.graph.createNode('RECTANGLE', store.state.currentPageId, { name: 'Box' })
    store.clearSelection()
    expect(mode.session).not.toBeNull()
    store.select([other.id])
    expect(mode.session).toBeNull()
  })

  test('happens when its layer is deleted, which needs no words', async () => {
    const { store, mode, id } = await openHalves()
    store.graph.deleteNode(id)
    expect(mode.session).toBeNull()
    expect(toasts()).toEqual([])
  })

  test('is said when the layer no longer shows the picture', async () => {
    const { store, mode, id } = await openHalves()
    store.graph.updateNode(id, { fills: [] })
    expect(mode.session).toBeNull()
    expect(toasts()).toEqual(['The picture could not be shown any more, so editing it has ended.'])
  })

  test('is what another picture on the layer does, so lifted pixels would go with it', async () => {
    const { store, mode } = await openHalves()
    pictureSettings.front = [255, 0, 0]
    drag(mode, 'bucket', [[10, 10]])
    await settled(mode)
    startTransform(mode)
    placeTransform(mode, { placed: { ...UNMOVED, moveX: 5 } })
    const [shown] = selectedPictures(store)
    replacePicture(store, shown, new Uint8Array(encodePNG(new TileGrid(SIZE, SIZE))))
    expect(mode.session).toBeNull()
    expect(toasts()).toEqual(['The picture could not be shown any more, so editing it has ended.'])
    // What was painted before is a step of its own and comes back; the lifted pixels never were one.
    expect(labels(store)).toEqual(['Fill', 'Replace picture'])
  })

  test('is not what the look or the crop of the layer does', async () => {
    const { store, mode, id } = await openHalves()
    pictureSettings.front = [255, 0, 0]
    startTransform(mode)
    placeTransform(mode, { placed: { ...UNMOVED, moveX: 5 } })
    const [shown] = selectedPictures(store)
    const adjuster = createPictureAdjuster(store, () => shown)
    adjuster.update({ ...shown.fill, filters: { exposure: 0.5 } })
    const [again] = selectedPictures(store)
    applyCrop(store, again, { x: 0, y: 0, width: 32, height: 64 })
    expect(mode.session).not.toBeNull()
    commitTransform(mode)
    const [fill] = store.graph.getNode(id)?.fills ?? []
    expect(fill.filters?.exposure).toBe(0.5)
    expect(store.graph.getNode(id)?.width).toBe(32)
    expect(mode.session?.colorAt(2, 10)).toEqual(CLEAR)
    expect(mode.session?.colorAt(36, 10)).toEqual(BLUE)
    expect(labels(store)).toEqual(['Adjust picture', 'Crop picture', 'Transform pixels'])
  })

  test('is not said when the person leaves', async () => {
    const { store } = await openHalves()
    await leavePicture(store)
    expect(toasts()).toEqual([])
  })

  test('a layer locked meanwhile takes no stroke and says why', async () => {
    const { store, mode, id } = await openHalves()
    store.graph.updateNode(id, { locked: true })
    drag(mode, 'brush', [
      [5, 5],
      [20, 5]
    ])
    expect(mode.session?.colorAt(10, 5)).toEqual(BLUE)
    expect(toasts()).toEqual(['This layer is locked.'])
  })

  test('keeps what was painted', async () => {
    const { store, mode, id } = await openHalves()
    pictureSettings.front = [255, 0, 0]
    drag(mode, 'bucket', [[10, 10]])
    await settled(mode)
    await leavePicture(store)
    await openPicture(store, id)
    expect(mode.session?.colorAt(10, 10)).toEqual(RED)
  })
})

describe('new pictures', () => {
  test('an empty one is see-through and open at once', async () => {
    const { store, mode } = await openHalves()
    await createEmptyPicture(store, { width: 40, height: 30 })
    expect([mode.session?.width, mode.session?.height]).toEqual([40, 30])
    expect(mode.session?.colorAt(20, 15)).toEqual([0, 0, 0, 0])
  })

  test('one too large is refused with a reason', async () => {
    const { store, mode } = await openHalves()
    const { session } = mode
    await createEmptyPicture(store, { width: 20_000, height: 10 })
    expect(toasts()).toHaveLength(1)
    expect(mode.session).toBe(session)
  })

  test('selected pixels go to a layer of their own, which is painted on next', async () => {
    const { store, mode, id } = await openHalves()
    drag(mode, 'rectangle', [
      [0, 0],
      [10, 10]
    ])
    await copyToLayer(store)
    expect(toasts()).toEqual([])
    expect(mode.session?.nodeId).not.toBe(id)
    expect(mode.session?.colorAt(5, 5)).toEqual(BLUE)
    expect(store.graph.getNode(id)?.width).toBe(SIZE)
  })
})
