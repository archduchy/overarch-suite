/** What the picture panel does with how a picture was made, with real pixels and real files. */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

import { exportFigFile, parseFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { decodePNG, encodePNG, TileGrid } from '@open-pencil/pixels'
import { withImage } from '@open-pencil/scene-graph/media'
import { recipeOf } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import { setBoardStanding } from '@/app/collab/hosting/boards'
import { pictureMode } from '@/app/editor/picture-mode/state'
import { removeBackgrounds } from '@/app/editor/picture/background/remove'
import {
  forgetOriginal,
  hasMask,
  hasOriginal,
  keepShownPicture,
  putBackPicture,
  recipeNotice
} from '@/app/editor/picture/recipe'
import { toast } from '@/app/shell/ui'

import {
  addPicture,
  createEditorStore,
  look,
  pictureAt,
  steps,
  type EditorStore
} from '#tests/helpers/picture/document'
import { useWorkerDouble, type WorkerDouble } from '#tests/helpers/picture/worker'

const SIZE = 48

function redOnWhite(): Uint8Array<ArrayBuffer> {
  const rgba = new Uint8ClampedArray(SIZE * SIZE * 4).fill(255)
  for (let y = 16; y < 32; y++) {
    for (let x = 16; x < 32; x++) rgba.set([255, 0, 0, 255], (y * SIZE + x) * 4)
  }
  return new Uint8Array(encodePNG(TileGrid.fromRgba(rgba, SIZE, SIZE)))
}

let worker: WorkerDouble
let store: EditorStore
let id: string
beforeAll(initCodec)
beforeEach(async () => {
  worker = useWorkerDouble()
  worker.real = true
  store = createEditorStore()
  id = addPicture(store, redOnWhite(), { width: SIZE, height: SIZE })
  await removeBackgrounds(store, [pictureAt(store, id)])
})
afterEach(() => worker.restore())

const picture = () => pictureAt(store, id)
const node = () => expectDefined(store.graph.getNode(id), 'layer')
const alphas = async (name = picture().hash) => {
  const grid = await decodePNG(expectDefined(store.graph.images.get(name), 'picture'))
  return [grid.colorAt(4, 4)[3], grid.colorAt(20, 20)[3]]
}

/** Another picture in the layer, put there by something that knows nothing of masks. */
function replaceElsewhere(): void {
  const bytes = new Uint8Array(encodePNG(new TileGrid(SIZE, SIZE)))
  const [fill] = node().fills
  store.updateNodeWithUndo(id, { fills: [withImage(fill, store.storeImage(bytes), bytes)] }, 'Edit')
}

describe('a picture with its background removed', () => {
  test('keeps the whole picture under a mask', async () => {
    const recipe = expectDefined(recipeOf(node()), 'recipe')
    expect(hasMask(picture())).toBe(true)
    expect(recipeNotice(store, picture())).toBeNull()
    expect(await alphas()).toEqual([0, 255])
    expect(await alphas(recipe.source)).toEqual([255, 255])
    const mask = await decodePNG(
      expectDefined(store.graph.images.get(expectDefined(recipe.mask, 'mask').image), 'mask')
    )
    expect(mask.colorAt(4, 4)).toEqual([0, 0, 0, 255])
    expect(mask.colorAt(20, 20)).toEqual([255, 255, 255, 255])
  })

  test('can be put back when another picture took its place', async () => {
    const before = look(store, id)
    replaceElsewhere()
    expect(recipeNotice(store, picture())).toBe('changed-elsewhere')
    expect(hasMask(picture())).toBe(false)
    putBackPicture(store, picture())
    expect(recipeNotice(store, picture())).toBeNull()
    expect(look(store, id).fills[0].imageHash).toBe(before.fills[0].imageHash)
    expect(await alphas()).toEqual([0, 255])
    store.undoAction()
    expect(recipeNotice(store, picture())).toBe('changed-elsewhere')
  })

  test('or the other picture is kept, and the notice goes', () => {
    replaceElsewhere()
    const { hash } = picture()
    const count = steps(store)
    keepShownPicture(store, picture())
    expect(picture().hash).toBe(hash)
    expect(recipeNotice(store, picture())).toBeNull()
    expect(recipeOf(node())).toBeNull()
    expect(steps(store)).toBe(count + 1)
  })

  test('says when a part of it is missing', () => {
    store.graph.images.delete(expectDefined(recipeOf(node()), 'recipe').source)
    expect(recipeNotice(store, picture())).toBe('incomplete')
  })
})

describe('forgetting the original', () => {
  const reopened = async () => {
    const graph = await parseFigFile((await exportFigFile(store.graph)).slice().buffer)
    populateAllFigPages(graph)
    return graph.images.size
  }

  test('asks when a mask goes with it, and then no file has more than what shows', async () => {
    const before = look(store, id)
    expect(await reopened()).toBe(3)
    forgetOriginal(store, picture())
    const { question } = pictureMode(store)
    expect(question?.about).toBe('forget')
    expect(look(store, id)).toEqual(before)

    pictureMode(store).question = null
    await question?.yes()
    expect(hasOriginal(picture())).toBe(false)
    expect(hasMask(picture())).toBe(false)
    expect(picture().hash).toBe(expectDefined(before.fills[0].imageHash, 'picture'))
    expect(await reopened()).toBe(1)

    store.undoAction()
    expect(look(store, id)).toEqual(before)
    expect(await reopened()).toBe(3)
  })
})

describe('what others already have', () => {
  const said = () => toast.toasts.value.map(({ message }) => message)
  const forget = () => {
    toast.toasts.value = []
    forgetOriginal(store, picture())
    void pictureMode(store).question?.yes()
  }

  test('forgetting on a board says that its people may still have the picture', () => {
    setBoardStanding(store, {
      part: 'host',
      role: 'edit',
      guests: 0,
      keptByHost: false,
      mayKeepCopy: true
    })
    forget()
    setBoardStanding(store, null)
    expect(hasOriginal(picture())).toBe(false)
    expect(said()).toEqual([expect.stringContaining('People on this board may still have')])
  })

  test('elsewhere it says nothing', () => {
    forget()
    expect(said()).toEqual([])
  })
})
