/** A layer notes its original for painting and for a removal alike; what follows must fit both. */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { exportFigFile, parseFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { decodePNG, encodePNG, TileGrid } from '@open-pencil/pixels'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { recipeOf } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'
import { repoPath } from '@open-pencil/test-support/paths'
import { messageStores } from '@open-pencil/vue/i18n'

import { leavePicture, openPicture } from '@/app/editor/picture-mode/open'
import { defaultPictureSettings, pictureSettings } from '@/app/editor/picture-mode/settings'
import { pictureMode } from '@/app/editor/picture-mode/state'
import {
  applyPreview,
  removeBackgrounds,
  reviseRemoval
} from '@/app/editor/picture/background/remove'
import { isBackgroundRemoved } from '@/app/editor/picture/background/removed'
import { bringBackOriginals } from '@/app/editor/picture/edits'
import { pictureState } from '@/app/editor/picture/state'

import { drag, settled } from '#tests/helpers/picture-mode/session'
import {
  addPicture,
  createEditorStore,
  look,
  pictureAt,
  removed,
  toasts,
  type EditorStore
} from '#tests/helpers/picture/document'
import { useWorkerDouble, type WorkerDouble } from '#tests/helpers/picture/worker'
import { clearToasts } from '#tests/helpers/toasts'

const messages = messageStores.picture.get()
const SIZE = 64
const WHITE = [255, 255, 255, 255]
const BLUE = [0, 0, 255, 255]
const RED = [255, 0, 0, 255]
const GONE = [0, 0, 0, 0]

/** A blue square of 24 by 24 on white: the picture in the file made with 1.6.0, too. */
function blueOnWhite(): Uint8Array<ArrayBuffer> {
  const rgba = new Uint8ClampedArray(SIZE * SIZE * 4).fill(255)
  for (let y = 20; y < 44; y++) {
    for (let x = 20; x < 44; x++) rgba.set(BLUE, (y * SIZE + x) * 4)
  }
  return new Uint8Array(encodePNG(TileGrid.fromRgba(rgba, SIZE, SIZE)))
}

let worker: WorkerDouble
let store: EditorStore
let id: string
beforeAll(async () => {
  await initCodec()
  await getCanvasKit()
})
beforeEach(() => {
  clearToasts()
  Object.assign(pictureSettings, defaultPictureSettings(), { front: [255, 0, 0] })
  worker = useWorkerDouble()
  worker.real = true
  store = createEditorStore()
  id = addPicture(store, blueOnWhite(), { width: SIZE, height: SIZE })
})
afterEach(() => {
  expect(worker.open()).toBe(0)
  worker.restore()
  clearToasts()
})

async function pixels(graph: SceneGraph, name: string): Promise<number[]> {
  const grid = await decodePNG(expectDefined(graph.images.get(name), 'picture'))
  return [...grid.toRgba()]
}
const shown = () => pixels(store.graph, pictureAt(store, id).hash)
const at = (rgba: number[], x: number, y: number) =>
  rgba.slice((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4)

/** A pixel that is see-through shows no color, whichever it has. */
const seen = (pixel: number[]) => (pixel[3] === 0 ? GONE : pixel)

/** What it shows of the border, of the blue square, and of the place that gets painted red. */
async function looks(name = pictureAt(store, id).hash, y = 8) {
  const rgba = await pixels(store.graph, name)
  return [at(rgba, 60, 60), at(rgba, 32, 40), at(rgba, y, y)].map(seen)
}

const masked = () => recipeOf(expectDefined(store.graph.getNode(id), 'layer'))

/** Paints a red line of one pixel, at the top left or in the blue square, as a person does. */
async function paint(y = 8, from = y - 4) {
  await openPicture(store, id)
  const mode = pictureMode(store)
  pictureSettings.pencil.size = 1
  drag(mode, 'pencil', [
    [from, y],
    [from + 8, y]
  ])
  await settled(mode)
  await leavePicture(store)
}

const remove = () => removeBackgrounds(store, [pictureAt(store, id)])
const isRemoved = () => isBackgroundRemoved(store, pictureAt(store, id))

/** The document as a file has it: another window, which knows only what is in it. */
async function reopen() {
  const bytes = await exportFigFile(store.graph)
  await openFile(bytes.slice().buffer)
}

async function openFile(bytes: ArrayBuffer) {
  const graph = await parseFigFile(bytes)
  populateAllFigPages(graph)
  store = createEditorStore(graph)
  id = expectDefined(
    [...graph.nodes.values()].find(({ name }) => name === 'Photo'),
    'layer'
  ).id
}

describe('a background goes from the picture as it looks now', () => {
  test('removed: it can be tried another way, but not removed again', async () => {
    const first = pictureAt(store, id).hash
    await remove()
    expect(await looks()).toEqual([GONE, BLUE, GONE])
    expect(isRemoved()).toBe(true)
    for (const again of [remove, () => reopen().then(remove)]) {
      clearToasts()
      await again()
      expect(toasts()).toEqual([messages.alreadyRemoved])
      expect(isRemoved()).toBe(true)
      expect(pictureAt(store, id).original).toBe(first)
      reviseRemoval(store, pictureAt(store, id))
      expect(pictureState(store).preview?.source).toBe(first)
      pictureState(store).preview = null
    }
  })

  test('painted: the painting stays, and one undo brings the painted picture back', async () => {
    const first = pictureAt(store, id).hash
    await paint()
    expect(await looks()).toEqual([WHITE, BLUE, RED])
    expect(isRemoved()).toBe(false)
    reviseRemoval(store, pictureAt(store, id))
    expect(pictureState(store).preview).toBeNull()
    const before = look(store, id)
    const painted = await shown()

    await remove()
    expect(toasts()).toEqual([])
    expect(await looks()).toEqual([GONE, BLUE, RED])
    expect(isRemoved()).toBe(true)
    expect(pictureAt(store, id).original).toBe(first)

    store.undoAction()
    expect(look(store, id)).toEqual(before)
    expect(await shown()).toEqual(painted)
    store.redoAction()
    expect(await looks()).toEqual([GONE, BLUE, RED])

    bringBackOriginals(store, [pictureAt(store, id)])
    expect(await looks()).toEqual([WHITE, BLUE, WHITE])
    expect(pictureAt(store, id)).toMatchObject({ hash: first, original: null })
  })

  test('painted, then removed: trying another way keeps the painting', async () => {
    await paint()
    const painted = await shown()
    await remove()
    const picture = pictureAt(store, id)
    reviseRemoval(store, picture)
    const preview = expectDefined(pictureState(store).preview, 'preview')
    expect(await pixels(store.graph, preview.source)).toEqual(painted)
    pictureState(store).preview = null

    await removeBackgrounds(store, [picture], { ...preview.options, holes: true })
    expect(await looks()).toEqual([GONE, BLUE, RED])
    expect(pictureAt(store, id).original).toBe(picture.original)
  })

  test('painted, then removed, in a file: nothing offers to start before the painting', async () => {
    const first = pictureAt(store, id).hash
    await paint()
    await remove()
    await reopen()
    expect(await looks()).toEqual([GONE, BLUE, RED])
    expect(pictureAt(store, id).original).toBe(first)
    expect(isRemoved()).toBe(false)
    reviseRemoval(store, pictureAt(store, id))
    expect(pictureState(store).preview).toBeNull()
    // The painted picture is what the mask lies on, so the file has it: with the picture that
    // shows, the mask, and the first one, there are four.
    expect(store.graph.images.size).toBe(4)
    expect(await looks(expectDefined(masked(), 'recipe').source)).toEqual([WHITE, BLUE, RED])

    // Another removal would put a new mask in the place of this one, which is asked first.
    await remove()
    expect(toasts()).toEqual([])
    const { question } = pictureMode(store)
    expect(question?.about).toBe('replace-mask')
    expect(await looks()).toEqual([GONE, BLUE, RED])
    bringBackOriginals(store, [pictureAt(store, id)])
    expect(await looks()).toEqual([WHITE, BLUE, WHITE])
  })

  test('removed, then painted: it counts as painted, here and from a file', async () => {
    const first = pictureAt(store, id).hash
    await remove()
    await paint(28)
    const shows = [GONE, BLUE, RED]
    for (const open of [async () => undefined, reopen]) {
      await open()
      expect(await looks(undefined, 28)).toEqual(shows)
      expect(isRemoved()).toBe(false)
      reviseRemoval(store, pictureAt(store, id))
      expect(pictureState(store).preview).toBeNull()
      expect(pictureAt(store, id).original).toBe(first)
    }
    await remove()
    expect(await looks(undefined, 28)).toEqual(shows)
    const again = expectDefined(pictureMode(store).question, 'question')
    pictureMode(store).question = null
    await again.yes()
    expect(await looks(undefined, 28)).toEqual(shows)
    bringBackOriginals(store, [pictureAt(store, id)])
    expect(await looks(undefined, 28)).toEqual([WHITE, BLUE, BLUE])
    expect(masked()).toBeNull()
  })

  test('removed, then painted beside what is left: the mask hides it, which is said once', async () => {
    await remove()
    const before = await shown()
    await openPicture(store, id)
    const mode = pictureMode(store)
    pictureSettings.pencil.size = 1
    const line = (y: number) =>
      drag(mode, 'pencil', [
        [4, y],
        [12, y]
      ])
    line(8)
    line(10)
    await settled(mode)
    await leavePicture(store)
    expect(toasts()).toEqual([messageStores.painting.get().hiddenByMask])
    expect(before.filter((_, index) => index % 4 === 3)).toEqual(
      (await shown()).filter((_, index) => index % 4 === 3)
    )
    // It is there, under the mask.
    expect(await looks(expectDefined(masked(), 'recipe').source)).toEqual([WHITE, BLUE, RED])
  })

  test('a painted picture from a file loses its background with the painting left', async () => {
    const first = pictureAt(store, id).hash
    // Undo puts a layer's notes back in another order, which says nothing.
    const entries = () => {
      const { pluginData, ...rest } = look(store, id)
      return { ...rest, pluginData: Object.fromEntries(pluginData.map((e) => [e.key, e.value])) }
    }
    await paint()
    await reopen()
    expect(isRemoved()).toBe(false)
    const before = entries()
    await remove()
    expect(await looks()).toEqual([GONE, BLUE, RED])
    expect(pictureAt(store, id).original).toBe(first)
    store.undoAction()
    expect(entries()).toEqual(before)
  })

  test('several at once: only the one whose background went is left out', async () => {
    const [plain, done] = [1, 2].map((x) =>
      addPicture(store, blueOnWhite(), { x: x * 100, width: SIZE, height: SIZE })
    )
    await removeBackgrounds(store, [pictureAt(store, done)])
    await paint()
    worker.given.length = 0
    await removeBackgrounds(
      store,
      [id, plain, done].map((each) => pictureAt(store, each))
    )
    expect(worker.given).toHaveLength(2)
    expect(await looks()).toEqual([GONE, BLUE, RED])
    expect(await looks(pictureAt(store, plain).hash)).toEqual([GONE, BLUE, GONE])
    store.undoAction()
    expect(await looks()).toEqual([WHITE, BLUE, RED])
  })

  test('a doubtful result of a painted picture is applied to what was painted', async () => {
    const first = pictureAt(store, id).hash
    await paint()
    const { hash } = pictureAt(store, id)
    worker.real = false
    const png = new Uint8Array(encodePNG(await decodePNG(blueOnWhite())))
    const outcome = removed(png, { doubt: 'uneven' })
    worker.outcomes = [outcome]
    await remove()
    const preview = expectDefined(pictureState(store).preview, 'preview')
    expect(preview.hash).toBe(hash)
    expect(await looks(preview.source)).toEqual([WHITE, BLUE, RED])
    preview.tried?.remover.close()
    if (outcome.status !== 'done') throw new Error('No outcome')
    applyPreview(store, preview, preview.options, outcome)
    expect(pictureAt(store, id).original).toBe(first)
    store.undoAction()
    expect(pictureAt(store, id).hash).toBe(hash)
  })
})

describe('a file made with 1.6.0', () => {
  beforeEach(async () => {
    await openFile(
      await Bun.file(repoPath('tests/fixtures/picture-removed-1.6.0.fig')).arrayBuffer()
    )
  })

  test('has its background removed, as it was there', async () => {
    const { original } = pictureAt(store, id)
    expect(await looks()).toEqual([GONE, BLUE, GONE])
    expect(isRemoved()).toBe(true)
    await remove()
    expect(toasts()).toEqual([messages.alreadyRemoved])
    reviseRemoval(store, pictureAt(store, id))
    expect(pictureState(store).preview?.source).toBe(expectDefined(original, 'original'))
    pictureState(store).preview = null
    bringBackOriginals(store, [pictureAt(store, id)])
    expect(await looks()).toEqual([WHITE, BLUE, WHITE])
  })

  test('is a painted picture once it is painted on, and keeps its way back', async () => {
    const { original } = pictureAt(store, id)
    await paint()
    expect(await looks()).toEqual([GONE, BLUE, RED])
    expect(isRemoved()).toBe(false)
    expect(pictureAt(store, id).original).toBe(original)
    store.undoAction()
    expect(isRemoved()).toBe(true)
    expect(await looks()).toEqual([GONE, BLUE, GONE])
  })
})
