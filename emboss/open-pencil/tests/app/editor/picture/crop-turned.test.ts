/** Photos a phone stores sideways are cropped as they are shown, not as they are stored. */
import { afterEach, beforeEach, expect, test } from 'bun:test'

import { withOffscreenRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { renderNodesToImage } from '@open-pencil/core/io/formats/raster'
import { shownImageSize } from '@open-pencil/scene-graph/images'
import { expectDefined } from '@open-pencil/test-support/assert'

import { useCrop } from '@/app/editor/picture/crop/use-crop'
import { pictureState } from '@/app/editor/picture/state'

import {
  addPicture,
  createEditorStore,
  look,
  type EditorStore
} from '#tests/helpers/picture/document'
import { decodedSize, turnedJPEG } from '#tests/helpers/picture/photo'
import { clearToasts } from '#tests/helpers/toasts'

const ck = await getCanvasKit()
const ORIENTATIONS = [1, 2, 3, 4, 5, 6, 7, 8]
let store: EditorStore
beforeEach(() => {
  store = createEditorStore()
})
afterEach(clearToasts)

/** The layer's pixels, as the canvas draws it. */
async function drawnPixels(id: string) {
  const png = await withOffscreenRenderer(ck, async (renderer) =>
    renderNodesToImage(ck, renderer, store.graph, store.state.currentPageId, [id], {
      scale: 1,
      format: 'PNG'
    })
  )
  const image = expectDefined(ck.MakeImageFromEncoded(expectDefined(png, 'PNG')), 'image')
  const [width, height] = [image.width(), image.height()]
  const pixels = expectDefined(
    image.readPixels(0, 0, {
      width,
      height,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB
    }),
    'pixels'
  )
  image.delete()
  const at = (x: number, y: number) => {
    const start = (y * width + x) * 4
    return Array.from(pixels.slice(start, start + 3))
  }
  return { width, height, at }
}

test.each(ORIENTATIONS)('orientation %i reads as the size the canvas draws', (orientation) => {
  const bytes = turnedJPEG(orientation)
  expect(shownImageSize(bytes)).toEqual(decodedSize(bytes))
})

test.each(ORIENTATIONS)('orientation %i is cropped to the part inside the frame', async (turn) => {
  const bytes = turnedJPEG(turn)
  const { width, height } = decodedSize(bytes)
  const id = addPicture(store, bytes, { width, height })
  const before = await drawnPixels(id)
  pictureState(store).cropping = id
  const crop = useCrop(store)
  // The layer shows the whole photo, so the frame starts on all of it.
  const whole = { x: 0, y: 0, width, height }
  expect(crop.subject.value).toMatchObject({ size: { width, height }, bounds: whole })
  expect(crop.frame.value).toEqual(whole)

  crop.type('height', height / 2)
  crop.type('y', height / 2)
  crop.apply()
  expect(look(store, id)).toMatchObject({ x: 0, y: height / 2, width, height: height / 2 })
  expect(look(store, id).fills[0].imageTransform).toEqual({
    m00: 1,
    m01: 0,
    m02: 0,
    m10: 0,
    m11: 0.5,
    m12: 0.5
  })
  const after = await drawnPixels(id)
  expect([after.width, after.height]).toEqual([width, height / 2])
  for (let x = 25; x < width; x += 50) {
    for (let y = 25; y < height / 2; y += 50) {
      const old = before.at(x, y + height / 2)
      after.at(x, y).forEach((value, i) => expect(Math.abs(value - old[i])).toBeLessThan(8))
    }
  }

  // The whole photo comes back in its own proportions.
  pictureState(store).cropping = id
  const again = useCrop(store)
  again.showAll()
  again.apply()
  expect(look(store, id)).toMatchObject({ x: 0, y: 0, width, height })
})
