import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { DEFAULT_REMOVAL } from '@open-pencil/core/images'
import { ANIMATED_GIF } from '@open-pencil/test-support/media'
import { messageStores } from '@open-pencil/vue/i18n'

import { setBoardStanding, type BoardStanding } from '@/app/collab/hosting/boards'
import {
  applyPreview,
  removeBackgrounds,
  reviseRemoval
} from '@/app/editor/picture/background/remove'
import { bringBackOriginals } from '@/app/editor/picture/edits'
import { pictureState } from '@/app/editor/picture/state'

import {
  addPicture,
  createEditorStore,
  look,
  pictureAt,
  png,
  removed,
  steps,
  toasts,
  type EditorStore
} from '#tests/helpers/picture/document'
import { useWorkerDouble, type WorkerDouble } from '#tests/helpers/picture/worker'
import { clearToasts } from '#tests/helpers/toasts'

const messages = messageStores.picture.get()
let worker: WorkerDouble
let store: EditorStore
beforeEach(() => {
  clearToasts()
  worker = useWorkerDouble()
  store = createEditorStore()
})
afterEach(() => {
  expect(worker.open()).toBe(0)
  worker.restore()
  clearToasts()
})

const remove = (...ids: string[]) =>
  removeBackgrounds(
    store,
    ids.map((id) => pictureAt(store, id))
  )

describe('removing a plain background', () => {
  test('is one undo step, keeps the original, and brings it back in one more', async () => {
    const id = addPicture(store)
    const before = look(store, id)
    const original = pictureAt(store, id).hash
    worker.outcomes = [removed(png(2))]
    await remove(id)

    const after = look(store, id)
    expect(worker.given).toEqual([png(1)])
    expect(store.graph.images.get(pictureAt(store, id).hash)).toEqual(png(2))
    expect(pictureAt(store, id).original).toBe(original)
    expect(steps(store)).toBe(1)
    store.undoAction()
    expect(look(store, id)).toEqual(before)
    store.redoAction()
    expect(look(store, id)).toEqual(after)

    bringBackOriginals(store, [pictureAt(store, id)])
    expect(look(store, id)).toEqual(before)
    expect(steps(store)).toBe(2)
    store.undoAction()
    expect(look(store, id)).toEqual(after)
    expect(toasts()).toEqual([])
  })

  test('says when a hole kept its background, and clears it from the original', async () => {
    const id = addPicture(store)
    const original = pictureAt(store, id).hash
    worker.outcomes = [removed(png(2), { holes: true }), removed(png(3), { holes: true })]
    await remove(id)
    const { records } = pictureState(store)
    expect(records.get(pictureAt(store, id).hash)?.holeKept).toBe(true)

    await removeBackgrounds(store, [pictureAt(store, id)], { ...DEFAULT_REMOVAL, holes: true })
    expect(worker.given).toEqual([png(1), png(1)])
    expect(records.get(pictureAt(store, id).hash)?.holeKept).toBe(false)
    expect(pictureAt(store, id).original).toBe(original)
    expect(steps(store)).toBe(2)
  })

  test('takes several pictures in one step and counts those that need a look', async () => {
    const ids = [1, 3, 5, 7].map((tail) => addPicture(store, png(tail)))
    const before = ids.map((id) => look(store, id))
    worker.outcomes = [
      removed(png(2)),
      removed(png(4), { doubt: 'faint' }),
      { status: 'refused', reason: 'busy' },
      removed(png(8))
    ]
    await remove(...ids)
    expect(ids.map((id) => pictureAt(store, id).original !== null)).toEqual([
      true,
      false,
      false,
      true
    ])
    expect(toasts()).toEqual([messages.removedSome({ done: 2, count: 4 })])
    expect(steps(store)).toBe(1)

    bringBackOriginals(
      store,
      ids.map((id) => pictureAt(store, id))
    )
    expect(ids.map((id) => look(store, id))).toEqual(before)
    expect(steps(store)).toBe(2)
  })

  test('shows a doubtful one first and changes nothing until it is applied', async () => {
    const id = addPicture(store)
    const before = look(store, id)
    const images = store.graph.images.size
    const doubtful = removed(png(2), { doubt: 'uneven' })
    worker.outcomes = [doubtful]
    await remove(id)
    const state = pictureState(store)
    const { preview } = state
    expect(preview?.tried?.outcome).toBe(doubtful)
    expect(look(store, id)).toEqual(before)
    expect(store.graph.images.size).toBe(images)
    expect(store.undo.canUndo).toBeFalsy()

    preview?.tried?.remover.close()
    if (!preview || doubtful.status !== 'done') throw new Error('No preview')
    applyPreview(store, preview, preview.options, doubtful)
    expect(pictureAt(store, id).original).toBe(preview.hash)
    expect(steps(store)).toBe(1)

    reviseRemoval(store, pictureAt(store, id))
    expect(state.preview).toMatchObject({ source: preview.hash, options: preview.options })
  })

  test.each([
    ['busy', messages.refusedBusy],
    ['clear', messages.refusedClear],
    ['empty', messages.refusedEmpty],
    ['too-large', messages.tooLarge]
  ] as const)('says why nothing was removed: %s', async (reason, said) => {
    const id = addPicture(store)
    const before = look(store, id)
    worker.outcomes = [{ status: 'refused', reason }]
    await remove(id)
    expect(toasts()).toEqual([said])
    expect(look(store, id)).toEqual(before)
    expect(store.undo.canUndo).toBeFalsy()
  })

  test('says so when the worker fails', async () => {
    const id = addPicture(store)
    const { error } = console
    console.error = () => undefined
    await remove(id).finally(() => (console.error = error))
    expect(toasts()).toEqual([messages.removalFailed])
    expect(store.undo.canUndo).toBeFalsy()
    expect(pictureState(store).run).toBeNull()
  })

  test('leaves out one picture that cannot be read, and does the others', async () => {
    const ids = [1, 3, 5].map((tail) => addPicture(store, png(tail)))
    worker.outcomes = [removed(png(2)), 'fails', removed(png(6))]
    const { error } = console
    console.error = () => undefined
    await remove(...ids).finally(() => (console.error = error))
    expect(worker.given).toHaveLength(3)
    expect(ids.map((id) => pictureAt(store, id).original !== null)).toEqual([true, false, true])
    expect(toasts()).toEqual([messages.removedSome({ done: 2, count: 3 })])
    expect(steps(store)).toBe(1)
  })

  test('on someone else’s board, removes no more at once than the board takes', async () => {
    const ids = [1, 3, 5].map((tail) => addPicture(store, png(tail)))
    const large = (tail: number) => {
      const bytes = new Uint8Array(50 * 1024 * 1024)
      bytes.set(png(tail))
      return bytes
    }
    const answers = () => [2, 4, 6].map((tail) => removed(large(tail)))
    const standing: BoardStanding = {
      part: 'guest',
      role: 'edit',
      guests: 0,
      keptByHost: true,
      mayKeepCopy: true
    }
    setBoardStanding(store, standing)
    worker.outcomes = answers()
    await remove(...ids).finally(() => setBoardStanding(store, null))
    expect(ids.map((id) => pictureAt(store, id).original !== null)).toEqual([true, true, false])
    expect(toasts()).toEqual([messages.removedForBoard({ done: 2, count: 3 })])

    store.undoAction()
    worker.outcomes = answers()
    await remove(...ids)
    expect(ids.map((id) => pictureAt(store, id).original !== null)).toEqual([true, true, true])
  })

  test('stops at once on Cancel, with the pictures already done left alone too', async () => {
    const ids = [addPicture(store, png(1)), addPicture(store, png(3))]
    const before = ids.map((id) => look(store, id))
    worker.outcomes = [removed(png(2)), 'never']
    const running = remove(...ids)
    while (pictureState(store).run?.current !== 2) await Bun.sleep(1)
    pictureState(store).run?.cancel()
    await running
    expect(pictureState(store).run).toBeNull()
    expect(ids.map((id) => look(store, id))).toEqual(before)
    expect(store.undo.canUndo).toBeFalsy()
    expect(toasts()).toEqual([])
  })

  test('leaves a picture alone that changed, was locked or went meanwhile', async () => {
    const changes: ((id: string) => void)[] = [
      (id) => {
        const [fill] = look(store, id).fills
        store.updateNode(id, { fills: [{ ...fill, imageHash: store.storeImage(png(9)) }] })
      },
      (id) => store.updateNode(id, { locked: true }),
      (id) => store.graph.deleteNode(id)
    ]
    for (const change of changes) {
      clearToasts()
      const id = addPicture(store)
      worker.outcomes = [removed(png(2))]
      const running = remove(id)
      change(id)
      const before = store.graph.getNode(id)?.fills
      await running
      expect(store.graph.getNode(id)?.fills).toEqual(before)
      expect(toasts()).toEqual([messages.pictureChanged])
    }
  })

  test('says why it does nothing', async () => {
    const said = async (ids: string[]) => {
      clearToasts()
      const steps = store.undo.canUndo
      await remove(...ids)
      expect(store.undo.canUndo).toBe(steps)
      return toasts()
    }
    const locked = addPicture(store, png(1), { locked: true })
    const frame = store.graph.createNode('FRAME', store.state.currentPageId, { locked: true }).id
    const inside = addPicture(store, png(1), {}, frame)
    expect(await said([])).toEqual([messages.noPicture])
    expect(await said([locked])).toEqual([messages.locked])
    expect(await said([inside])).toEqual([messages.locked])
    expect(await said([addPicture(store, ANIMATED_GIF)])).toEqual([messages.moving])

    const done = addPicture(store)
    worker.outcomes = [removed(png(2))]
    await remove(done)
    expect(await said([done])).toEqual([messages.alreadyRemoved])

    clearToasts()
    bringBackOriginals(store, [pictureAt(store, addPicture(store))])
    expect(toasts()).toEqual([messages.alreadyOriginal])

    const free = addPicture(store)
    store.setReadOnly(true)
    expect(await said([free])).toEqual([messages.viewOnly])
  })
})
