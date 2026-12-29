import { describe, expect, test } from 'bun:test'

import { clampDrag } from '@/components/color-picker-panel/drag'

const view = { width: 1000, height: 600 }
const box = { left: 700, top: 100, width: 240, height: 400 }

describe('dragging a picker', () => {
  test('follows the pointer inside the window', () => {
    expect(clampDrag(box, { x: -100, y: 40 }, view)).toEqual({ x: -100, y: 40 })
  })

  test('stops at the window edges', () => {
    expect(clampDrag(box, { x: 500, y: -500 }, view)).toEqual({ x: 60, y: -100 })
    expect(clampDrag(box, { x: -900, y: 500 }, view)).toEqual({ x: -700, y: 100 })
  })
})
