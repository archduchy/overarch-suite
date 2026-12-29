/** A background goes a few seconds after it was asked for, whatever the person does meanwhile. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { createPictureAdjuster } from '@/app/editor/picture/adjust'
import { removeBackgrounds } from '@/app/editor/picture/background/remove'
import { applyCrop } from '@/app/editor/picture/crop/open'
import { replacePicture } from '@/app/editor/picture/edits'

import {
  addPicture,
  createEditorStore,
  look,
  pictureAt,
  png,
  removed,
  steps,
  type EditorStore
} from '#tests/helpers/picture/document'
import { useWorkerDouble, type WorkerDouble } from '#tests/helpers/picture/worker'
import { clearToasts } from '#tests/helpers/toasts'

let worker: WorkerDouble
let store: EditorStore
let id: string
beforeEach(() => {
  worker = useWorkerDouble()
  store = createEditorStore()
  id = addPicture(store)
})
afterEach(() => {
  worker.restore()
  clearToasts()
})

function undoAll() {
  while (store.undo.canUndo) store.undoAction()
}

/** What finishes on its own time and changes the picture: a removal, or a file that was read. */
const arrivals: [string, () => Promise<void>][] = [
  [
    'a removal',
    () => {
      worker.outcomes = [removed(png(2))]
      return removeBackgrounds(store, [pictureAt(store, id)])
    }
  ],
  [
    'another picture',
    async () => {
      await Bun.sleep(0)
      replacePicture(store, pictureAt(store, id), png(2))
    }
  ]
]
const shown = () => store.graph.images.get(pictureAt(store, id).hash)

describe.each(arrivals)('%s that arrives', (_, arrive) => {
  test('during a drag leaves nothing that undo cannot take back', async () => {
    const before = look(store, id)
    const adjuster = createPictureAdjuster(store, () => pictureAt(store, id))
    const expose = (exposure: number) =>
      adjuster.update({ ...pictureAt(store, id).fill, filters: { exposure } })
    const arriving = arrive()
    adjuster.startDrag()
    expose(0.1)
    expose(0.2)
    await arriving
    expect(shown()).toEqual(png(2))
    expose(0.4)
    adjuster.endDrag()
    expect(shown()).toEqual(png(2))
    undoAll()
    expect(look(store, id)).toEqual(before)
  })

  test.each([true, false])(
    'leaves a drag on another layer going, which then ends (kept: %p)',
    async (kept) => {
      const other = addPicture(store, png(3), { x: 300, y: 0, width: 40, height: 40 })
      const before = [look(store, id), look(store, other)]
      const stepsBefore = steps(store)
      const arriving = arrive()
      const drag = store.beginNodePreview('Resize')
      drag.update(other, { width: 60 })
      await arriving
      expect(shown()).toEqual(png(2))
      expect(drag.closed).toBe(false)
      drag.update(other, { width: 90 })
      if (kept) drag.commit()
      else drag.cancel()
      expect(store.graph.getNode(other)?.width).toBe(kept ? 90 : 40)
      expect(shown()).toEqual(png(2))
      expect(steps(store)).toBe(stepsBefore + (kept ? 2 : 1))
      while (steps(store) > stepsBefore) store.undoAction()
      expect([look(store, id), look(store, other)]).toEqual(before)
    }
  )

  test.each([true, false])(
    'while a value is typed, then kept (%p), is a step of its own',
    async (kept) => {
      const before = look(store, id)
      const typed = { ...before.fills[0], opacity: 0.5 }
      const arriving = arrive()
      // As a field does: its live changes are one open batch, which settles before a new step.
      let open = true
      store.undo.beginBatch('Change fills')
      const settle = () => {
        if (open) store.undo.commitBatch()
        open = false
      }
      const stop = store.undo.onBeforeHistory(settle)
      store.updateNodeWithUndo(id, { fills: [typed] }, 'Change fills')
      await arriving
      if (kept) settle()
      else if (open) store.undo.rollbackBatch()
      stop()
      expect(shown()).toEqual(png(2))
      expect(steps(store)).toBe(2)
      store.undoAction()
      expect(look(store, id).fills).toEqual([typed])
      undoAll()
      expect(look(store, id)).toEqual(before)
    }
  )
})

test('a crop refits the group around the picture, and one undo puts both back', () => {
  const label = addPicture(store, png(3), { x: 10, y: 10, width: 20, height: 20 })
  store.select([id, label])
  store.groupSelected()
  const [group] = store.state.selectedIds
  const before = [look(store, group), look(store, id)]
  expect(before[0]).toMatchObject({ x: 0, y: 0, width: 200, height: 150 })
  const stepsBefore = steps(store)

  applyCrop(store, pictureAt(store, id), { x: 50, y: 40, width: 50, height: 50 })
  expect(look(store, group)).toMatchObject({ x: 10, y: 10, width: 90, height: 80 })
  expect(look(store, id)).toMatchObject({ x: 40, y: 30, width: 50, height: 50 })
  expect(steps(store)).toBe(stepsBefore + 1)
  store.undoAction()
  expect([look(store, group), look(store, id)]).toEqual(before)
})
