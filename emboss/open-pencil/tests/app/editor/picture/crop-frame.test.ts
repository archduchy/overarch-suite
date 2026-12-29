import { describe, expect, test } from 'bun:test'

import type { Rect } from '@open-pencil/scene-graph/primitives'

import {
  movedFrame,
  resizedFrame,
  shapedFrame,
  startFrame,
  typedFrame,
  type CropHandle
} from '@/app/editor/picture/crop/window'

const bounds: Rect = { x: -50, y: 0, width: 200, height: 100 }
const frame: Rect = { x: 0, y: 0, width: 100, height: 100 }
const RIGHT: CropHandle = { x: 1, y: 0 }

describe('the crop frame', () => {
  test('starts on what the layer shows', () => {
    expect(startFrame({ width: 100, height: 100 }, null, bounds)).toEqual(frame)
  })

  test('starts on the picture where it leaves part of the layer empty', () => {
    const fitted = { x: 0, y: 25, width: 100, height: 50 }
    expect(startFrame({ width: 100, height: 100 }, null, fitted)).toEqual(fitted)
    expect(startFrame({ width: 100, height: 100 }, 1, fitted)).toEqual({
      x: 25,
      y: 25,
      width: 50,
      height: 50
    })
  })

  test('stops at the edges of the picture when moved', () => {
    expect(movedFrame(frame, { x: 500, y: 9 }, bounds)).toEqual({ ...frame, x: 50 })
    expect(movedFrame(frame, { x: -500, y: 0 }, bounds)).toEqual({ ...frame, x: -50 })
  })

  test('keeps the other edge when one is dragged', () => {
    expect(resizedFrame(frame, RIGHT, { x: 20, y: 40 }, bounds, null)).toEqual({
      ...frame,
      width: 120
    })
    const left = resizedFrame(frame, { x: -1, y: 0 }, { x: 30, y: 0 }, bounds, null)
    expect(left).toEqual({ x: 30, y: 0, width: 70, height: 100 })
  })

  test('never turns inside out or leaves the picture', () => {
    const flat = resizedFrame(frame, RIGHT, { x: -900, y: 0 }, bounds, null)
    expect(flat).toEqual({ ...frame, width: 1 })
    const wide = resizedFrame(frame, RIGHT, { x: 900, y: 0 }, bounds, null)
    expect(wide).toEqual({ ...frame, width: 150 })
  })

  test('keeps its shape, inside the picture, whatever is dragged', () => {
    const handles: CropHandle[] = [
      { x: 1, y: 1 },
      { x: -1, y: -1 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: -1, y: 0 },
      { x: 0, y: -1 }
    ]
    const start = { x: 10, y: 20, width: 40, height: 20 }
    for (const handle of handles) {
      for (const delta of [-300, -11, 0, 7, 300]) {
        const next = resizedFrame(start, handle, { x: delta, y: delta / 2 }, bounds, 2)
        expect(next.width / next.height).toBeCloseTo(2, 6)
        expect(next.x).toBeGreaterThanOrEqual(bounds.x)
        expect(next.y).toBeGreaterThanOrEqual(bounds.y)
        expect(next.x + next.width).toBeLessThanOrEqual(150 + 1e-9)
        expect(next.y + next.height).toBeLessThanOrEqual(100 + 1e-9)
      }
    }
  })

  test('takes a new shape around its middle', () => {
    expect(shapedFrame(frame, 2, bounds)).toEqual({ x: 0, y: 25, width: 100, height: 50 })
    expect(shapedFrame(frame, null, bounds)).toBe(frame)
  })

  test('takes typed numbers as far as the picture goes', () => {
    expect(typedFrame(frame, 'x', 20, bounds, null).x).toBe(20)
    expect(typedFrame(frame, 'width', 60, bounds, null)).toEqual({ ...frame, width: 60 })
    expect(typedFrame(frame, 'height', 50, bounds, 1)).toEqual({ ...frame, width: 50, height: 50 })
    expect(typedFrame(frame, 'width', 9999, bounds, null).width).toBe(150)
    expect(typedFrame(frame, 'width', Number.NaN, bounds, null)).toBe(frame)
  })
})
