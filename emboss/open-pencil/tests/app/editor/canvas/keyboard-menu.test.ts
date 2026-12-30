import { describe, expect, test } from 'bun:test'

import { isMenuKey, menuPointBeside } from '@/app/editor/canvas/keyboard-menu'

const canvas = { left: 200, top: 50, width: 800, height: 600 }
const view = { panX: 10, panY: 20, zoom: 2 }

function key(name: string, mods: Partial<KeyboardEvent> = {}) {
  return {
    key: name,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    ...mods
  } as KeyboardEvent
}

describe('the canvas menu opened by key', () => {
  test('opens for Shift+F10 and the menu key only', () => {
    expect(isMenuKey(key('F10', { shiftKey: true }))).toBe(true)
    expect(isMenuKey(key('ContextMenu'))).toBe(true)
    expect(isMenuKey(key('F10'))).toBe(false)
    expect(isMenuKey(key('F10', { shiftKey: true, ctrlKey: true }))).toBe(false)
  })

  test('opens beside the selection, at its top', () => {
    expect(menuPointBeside({ x: 100, y: 40, width: 50 }, view, canvas)).toEqual({
      clientX: 200 + 150 * 2 + 10 + 8,
      clientY: 50 + 40 * 2 + 20
    })
  })

  test('stays on the canvas when the selection is off it', () => {
    expect(menuPointBeside({ x: 4000, y: -900, width: 50 }, view, canvas)).toEqual({
      clientX: 999,
      clientY: 50
    })
  })
})
