import { afterEach, describe, expect, test } from 'bun:test'

import { setActiveEditorStore, type EditorStore } from '@/app/editor/active-store'
import { PICTURE_KEYS, pictureShortcuts, restsForPicture } from '@/app/editor/picture-mode/keys'
import { restsInPicture, runInPicture } from '@/app/editor/picture-mode/menu'
import { pressPictureKey } from '@/app/editor/picture-mode/press'
import { pictureSettings } from '@/app/editor/picture-mode/settings'
import type { PictureMode } from '@/app/editor/picture-mode/state'
import { startTransform } from '@/app/editor/picture-mode/transform'
import { createEditorStore } from '@/app/editor/session'

import { BLUE, CLEAR, drag, openHalves, settled } from '#tests/helpers/picture-mode/session'
import { clearToasts } from '#tests/helpers/toasts'

afterEach(clearToasts)

/** A key as the keyboard hands it on; only its name and time are read. */
let clock = 0
const key = (name = '') => ({ key: name, timeStamp: (clock += 1000) }) as KeyboardEvent

function keyboard(store: EditorStore, mode: PictureMode) {
  mode.press = (id, event) => pressPictureKey(store, mode, id, event)
  return (id: string, name?: string) => pressPictureKey(store, mode, id, key(name))
}

describe('keys of picture mode', () => {
  test('without a picture open they decline, and the editor keeps every key', () => {
    setActiveEditorStore(createEditorStore())
    for (const shortcut of pictureShortcuts()) expect(shortcut.run(key())).toBe(false)
    expect(restsForPicture(key(), { id: 'selection.delete' })).toBe(false)
  })

  test('with one open the other keys rest, all but undo and zooming', async () => {
    const { store } = await openHalves()
    setActiveEditorStore(store)
    const rests = (id: string) => restsForPicture(key(), { id })
    expect(rests('selection.delete')).toBe(true)
    expect(rests('nudge')).toBe(true)
    expect(rests('edit.undo')).toBe(false)
    expect(rests('edit.redo')).toBe(false)
    expect(rests('zoom-in-unmodified')).toBe(false)
    for (const { id } of pictureShortcuts()) expect(rests(id)).toBe(false)
  })

  test('every key does something, and no two share one', async () => {
    const chords = PICTURE_KEYS.flatMap(({ keys }) => keys)
    expect(new Set(chords).size).toBe(chords.length)
    for (const { id } of PICTURE_KEYS) {
      const { store, mode } = await openHalves()
      if (id === 'actual-size') continue
      expect(() => keyboard(store, mode)(id, '5')).not.toThrow()
      await settled(mode)
    }
  })

  test('100% has one pixel of the picture take one of the screen', async () => {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'window')
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { devicePixelRatio: 2 }
    })
    try {
      const { store, mode, id } = await openHalves()
      // Shown at half its size, so the page has to be twice as large.
      store.graph.updateNode(id, { width: 32, height: 32 })
      keyboard(store, mode)('actual-size')
      expect(store.state.zoom).toBeCloseTo(1, 6)
    } finally {
      if (before) Object.defineProperty(globalThis, 'window', before)
      else Reflect.deleteProperty(globalThis, 'window')
    }
  })

  test('tools, sizes, colors and opacity', async () => {
    const { store, mode } = await openHalves()
    const press = keyboard(store, mode)
    press('tool-rectangle')
    expect(mode.tool).toBe('rectangle')
    press('next-rectangle')
    expect(mode.tool).toBe('ellipse')
    press('tool-brush')
    press('larger')
    expect(pictureSettings.brush.size).toBe(25)
    press('softer')
    expect(pictureSettings.brush.hardness).toBe(0.5)
    press('opacity', '3')
    expect(pictureSettings.brush.opacity).toBe(0.3)
    press('swap-colors')
    expect(pictureSettings.front).toEqual([255, 255, 255])
    press('reset-colors')
    expect(pictureSettings.front).toEqual([0, 0, 0])
  })

  test('Escape takes back what is lifted first, and only then leaves', async () => {
    const { store, mode } = await openHalves()
    const press = keyboard(store, mode)
    drag(mode, 'rectangle', [
      [0, 0],
      [10, 10]
    ])
    startTransform(mode)
    press('leave')
    expect(mode.transform).toBeNull()
    expect(mode.session?.selection).not.toBeNull()
    drag(mode, 'polygon', [[20, 20]])
    press('leave')
    expect(mode.polygon).toBeNull()
    expect(mode.session).not.toBeNull()
    press('leave')
    expect(mode.session).toBeNull()
  })

  test('Delete clears the selected pixels and leaves the layer', async () => {
    const { store, mode, session, id } = await openHalves()
    const press = keyboard(store, mode)
    drag(mode, 'rectangle', [
      [0, 0],
      [10, 10]
    ])
    press('delete')
    await settled(mode)
    expect(session.colorAt(5, 5)).toEqual(CLEAR)
    expect(session.colorAt(15, 5)).toEqual(BLUE)
    expect(store.graph.getNode(id)).toBeDefined()
  })

  test('Undo gives a corner back, and else goes to the one history', async () => {
    const { store, mode } = await openHalves()
    const press = keyboard(store, mode)
    drag(mode, 'polygon', [[20, 20]])
    drag(mode, 'polygon', [[40, 20]])
    expect(press('undo-open')).toBe(true)
    expect(mode.polygon?.corners).toHaveLength(1)
    expect(press('undo-open')).toBe(true)
    expect(mode.polygon).toBeNull()
    expect(press('undo-open')).toBe(false)
  })
})

describe('menu commands with a picture open', () => {
  test('Delete and Select all mean its pixels, and commands about layers rest', async () => {
    const { store, mode, session, id } = await openHalves()
    keyboard(store, mode)
    expect(runInPicture(store, 'selection.selectAll')).toBe(true)
    expect(session.selection?.at(30, 60)).toBe(255)
    expect(runInPicture(store, 'selection.delete')).toBe(true)
    await settled(mode)
    expect(session.colorAt(5, 5)).toEqual(CLEAR)
    expect(store.graph.getNode(id)).toBeDefined()
    expect(restsInPicture(store, 'selection.duplicate')).toBe(true)
    expect(runInPicture(store, 'selection.duplicate')).toBe(true)
    expect(runInPicture(store, 'edit.undo')).toBe(false)
    expect(runInPicture(store, 'view.zoomFit')).toBe(false)
  })

  test('without one every command is the document’s', () => {
    const store = createEditorStore()
    expect(restsInPicture(store, 'selection.delete')).toBe(false)
    expect(runInPicture(store, 'selection.delete')).toBe(false)
  })
})
