import { beforeEach, describe, expect, test } from 'bun:test'

import { Window } from 'happy-dom'

import type { Fill } from '@open-pencil/scene-graph'

import { createPictureAdjuster, keepArrowKeys } from '@/app/editor/picture/adjust'

import {
  addPicture,
  createEditorStore,
  look,
  pictureAt,
  steps,
  type EditorStore
} from '#tests/helpers/picture/document'

let store: EditorStore
let id: string
beforeEach(() => {
  store = createEditorStore()
  id = addPicture(store)
})

function adjuster() {
  const made = createPictureAdjuster(store, () => pictureAt(store, id))
  const expose = (exposure: number) =>
    made.update({ ...pictureAt(store, id).fill, filters: { exposure } })
  return { ...made, expose }
}

describe('adjusting', () => {
  test('makes the keys pressed on one visit to a slider one step', () => {
    const before = look(store, id)
    const { expose, startVisit } = adjuster()
    startVisit()
    for (const value of [0.01, 0.02, 0.03, 0.04]) expose(value)
    expect(steps(store)).toBe(1)
    startVisit()
    expose(0.05)
    expect(steps(store)).toBe(2)
    store.undoAction()
    expect(pictureAt(store, id).fill.filters).toEqual({ exposure: 0.04 })
    store.undoAction()
    expect(look(store, id)).toEqual(before)
  })

  test('makes visits to two openings of the sliders two steps', () => {
    const openWith = (filters: NonNullable<Fill['filters']>) => {
      const opened = createPictureAdjuster(store, () => pictureAt(store, id))
      opened.startVisit()
      opened.update({ ...pictureAt(store, id).fill, filters })
      opened.endDrag()
    }
    openWith({ exposure: 0.1 })
    openWith({ exposure: 0.1, contrast: 0.1 })
    expect(steps(store)).toBe(2)
    store.undoAction()
    expect(pictureAt(store, id).fill.filters).toEqual({ exposure: 0.1 })
  })

  test('makes a drag one step, and Reset another', () => {
    const { expose, startDrag, endDrag, reset } = adjuster()
    startDrag()
    for (const value of [0.1, 0.3, 0.2]) expose(value)
    endDrag()
    expect(steps(store)).toBe(1)
    expect(pictureAt(store, id).fill.filters).toEqual({ exposure: 0.2 })
    reset()
    expect(steps(store)).toBe(2)
    expect(pictureAt(store, id).fill.filters).toBeUndefined()
  })

  test('keeps arrow keys from the editor, which would move the layer, and no others', async () => {
    const page = new Window()
    const sliders = page.document.createElement('div')
    const thumb = page.document.createElement('span')
    sliders.append(thumb)
    page.document.body.append(sliders)
    sliders.addEventListener('keydown', (event) => {
      // happy-dom's event has what the handler reads.
      if (event instanceof page.KeyboardEvent) keepArrowKeys(event)
    })
    const reached: string[] = []
    page.addEventListener('keydown', (event) => {
      if (event instanceof page.KeyboardEvent) reached.push(event.key)
    })
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Tab', 'Escape'])
      thumb.dispatchEvent(new page.KeyboardEvent('keydown', { key, bubbles: true }))
    expect(reached).toEqual(['Tab', 'Escape'])
    await page.happyDOM.close()
  })
})
