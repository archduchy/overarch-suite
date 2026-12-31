/** The panel and the layer list never have the whole file of a painted picture made for them. */
import { afterEach, expect, spyOn, test } from 'bun:test'

import { effectScope, nextTick } from 'vue'

import { pictureStoreOf } from '@open-pencil/core/pixels'
import { TileGrid } from '@open-pencil/pixels'
import { recipeOf } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import { addMask } from '@/app/editor/picture-mode/mask'
import { leavePicture } from '@/app/editor/picture-mode/open'
import { pictureSettings } from '@/app/editor/picture-mode/settings'
import { maskThumbnail, smallMask } from '@/app/editor/picture/mask-thumbnail'
import { isPictureMoving, pictureOf } from '@/app/editor/picture/shown'
import { usePictureFile } from '@/app/editor/picture/use-file'

import { drag, openHalves, settled } from '#tests/helpers/picture-mode/session'

const { createImageBitmap, ImageData } = globalThis
afterEach(() => Object.assign(globalThis, { createImageBitmap, ImageData }))

test('a mask is made small from its pixels: white where it shows, black where it hides', () => {
  const [width, height] = [640, 320]
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let y = 0; y < height; y++) {
    for (let x = width / 2; x < width; x++) rgba.set([0, 0, 0, 255], (y * width + x) * 4)
  }
  const small = smallMask(TileGrid.fromRgba(rgba, width, height))
  expect([small.width, small.height]).toEqual([32, 16])
  const row = [...small.data.subarray(32 * 4 * 8, 32 * 4 * 9)].filter((_, at) => at % 4 === 0)
  expect(row).toEqual(row.map((_, at) => (at < 16 ? 255 : 0)))
  expect(row).toHaveLength(32)
})

test('a mask just added shows in the list and the panel without a file made for it', async () => {
  const { store, mode, id } = await openHalves()
  await addMask(store, mode, 'all')
  await settled(mode)
  const node = expectDefined(store.graph.getNode(id), 'layer')
  const picture = expectDefined(pictureOf(node), 'picture')
  const mask = expectDefined(recipeOf(node)?.mask, 'mask')
  const made: { data: Uint8ClampedArray }[] = []
  Object.assign(globalThis, {
    ImageData: class {
      constructor(readonly data: Uint8ClampedArray) {}
    },
    createImageBitmap: async (from: { data: Uint8ClampedArray }) => {
      made.push(from)
      return { width: 1, height: 1 }
    }
  })
  const png = spyOn(expectDefined(pictureStoreOf(store.graph), 'store'), 'png')
  expect(isPictureMoving(store, picture)).toBe(false)
  expect(await maskThumbnail(store.graph, mask.image)).not.toBeNull()
  expect(png).not.toHaveBeenCalled()
  expect([...expectDefined(made[0], 'small picture').data.subarray(0, 4)]).toEqual([
    255, 255, 255, 255
  ])
  await leavePicture(store)
})

test('the picture a fill shows gets its file in the background', async () => {
  const { store, mode, id } = await openHalves()
  const painted = expectDefined(pictureStoreOf(store.graph), 'store')
  const encode = spyOn(painted, 'png')
  const hash = () => expectDefined(store.graph.getNode(id), 'layer').fills[0].imageHash
  const scope = effectScope()
  try {
    const file = expectDefined(
      scope.run(() => usePictureFile(store, hash)),
      'file'
    )
    pictureSettings.front = [255, 0, 0]
    const states = new Set<string | undefined>()
    for (const y of [5, 15, 25]) {
      drag(mode, 'brush', [
        [5, y],
        [50, y]
      ])
      await settled(mode)
      await store.pictures.settled()
      states.add(hash())
      expect(encode).not.toHaveBeenCalled()
    }
    expect(states.size).toBe(3)
    const last = expectDefined(hash(), 'picture')
    for (let turn = 0; turn < 500 && !painted.get(last)?.png; turn++) await Bun.sleep(1)
    await nextTick()
    await Bun.sleep(5)
    expect(file.value).toEqual(expectDefined(painted.get(last)?.png ?? undefined, 'file made'))
  } finally {
    scope.stop()
    await leavePicture(store)
  }
})
