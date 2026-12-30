import { describe, expect, test } from 'bun:test'

import type { Vector } from '@open-pencil/scene-graph/primitives'

import {
  boxPartAt,
  draggedBox,
  flipPlacement,
  isEmptyBox,
  isUnmoved,
  mapPoint,
  movePlacement,
  normalAngle,
  pictureToScreen,
  pixelScale,
  placementMatrix,
  pointerTrail,
  pullHandle,
  snapToAngle,
  snapToAxis,
  turnBox,
  UNMOVED
} from '#vue/canvas/picture'

const BOX = { x0: 10, y0: 20, x1: 50, y1: 40 }

function expectPoint(at: Vector, x: number, y: number) {
  expect(at.x).toBeCloseTo(x, 6)
  expect(at.y).toBeCloseTo(y, 6)
}

describe('the picture on the screen', () => {
  const view = { panX: 5, panY: 7, zoom: 2 }

  test('a turned and scaled picture maps pixel for pixel, past its edges too', () => {
    // Turned by a quarter and shown at three times its size, at 100, 50 of the page.
    const session = {
      width: 40,
      height: 30,
      toCanvas: ({ x, y }: Vector) => ({ x: 100 - y * 3, y: 50 + x * 3 })
    }
    const matrix = pictureToScreen(session, view)
    for (const point of [
      { x: 0, y: 0 },
      { x: 12.5, y: 7 },
      { x: -20, y: 90 }
    ]) {
      const page = session.toCanvas(point)
      expectPoint(mapPoint(matrix, point), page.x * 2 + 5, page.y * 2 + 7)
    }
    expect(pixelScale(matrix)).toBeCloseTo(6, 6)
  })
})

describe('what a pointer draws', () => {
  const place = (clientX: number, pressure: number, pointerType = 'pen') => ({
    clientX,
    clientY: 0,
    pressure,
    pointerType
  })
  const same = (point: Vector) => point

  test('every merged place counts, in order, with its own pressure', () => {
    const event = {
      ...place(3, 0.9),
      getCoalescedEvents: () => [place(1, 0.2), place(2, 0.5), place(3, 0.9)] as PointerEvent[]
    }
    expect(pointerTrail(event, same)).toEqual([
      { x: 1, y: 0, pressure: 0.2 },
      { x: 2, y: 0, pressure: 0.5 },
      { x: 3, y: 0, pressure: 0.9 }
    ])
  })

  test('an event with nothing merged is its own place, and a mouse presses fully', () => {
    const event = { ...place(4, 0.5, 'mouse'), getCoalescedEvents: () => [] }
    expect(pointerTrail(event, same)).toEqual([{ x: 4, y: 0, pressure: 1 }])
    expect(pointerTrail(place(4, 0, 'touch'), same)).toEqual([{ x: 4, y: 0, pressure: 1 }])
  })
})

describe('shapes that are dragged', () => {
  test('boxes lie on whole pixels, whichever way they are drawn', () => {
    expect(draggedBox({ x: 10.4, y: 20.6 }, { x: 3.2, y: 25.4 })).toEqual({
      x0: 3,
      y0: 21,
      x1: 10,
      y1: 25
    })
    expect(isEmptyBox(draggedBox({ x: 1, y: 1 }, { x: 1.2, y: 9 }))).toBe(true)
  })

  test('squares keep the direction, and centered ones grow both ways', () => {
    expect(draggedBox({ x: 10, y: 10 }, { x: 4, y: 12 }, { square: true })).toEqual({
      x0: 4,
      y0: 10,
      x1: 10,
      y1: 16
    })
    expect(draggedBox({ x: 10, y: 10 }, { x: 14, y: 11 }, { centered: true })).toEqual({
      x0: 6,
      y0: 9,
      x1: 14,
      y1: 11
    })
  })

  test('lines snap to 45 degrees and to one axis', () => {
    expectPoint(snapToAngle({ x: 0, y: 0 }, { x: 10, y: 1 }), 10, 0)
    expectPoint(snapToAngle({ x: 0, y: 0 }, { x: 10, y: 8 }), 9, 9)
    expect(snapToAxis({ x: 0, y: 0 }, { x: 3, y: -8 })).toEqual({ x: 0, y: -8 })
  })
})

describe('the box around lifted pixels', () => {
  const at = (placed: typeof UNMOVED, x: number, y: number) =>
    mapPoint(placementMatrix(BOX, placed), { x, y })

  test('left alone it changes nothing', () => {
    expect(isUnmoved(UNMOVED)).toBe(true)
    expectPoint(at(UNMOVED, 13, 27), 13, 27)
  })

  test('moves go by whole pixels', () => {
    const moved = movePlacement(UNMOVED, 3.4, -2.6)
    expectPoint(at(moved, 10, 20), 13, 17)
  })

  test('a pulled corner follows the pointer while the opposite one stays', () => {
    const pulled = pullHandle(BOX, UNMOVED, { h: 1, v: 1 }, { x: 90, y: 50 })
    expectPoint(at(pulled, 10, 20), 10, 20)
    expectPoint(at(pulled, 50, 40), 90, 50)
  })

  test('kept proportions grow both sides alike, and a side pulled past the other flips', () => {
    const kept = pullHandle(BOX, UNMOVED, { h: 1, v: 1 }, { x: 90, y: 41 }, { keep: true })
    expect(kept.scaleX).toBeCloseTo(2, 6)
    expect(kept.scaleY).toBeCloseTo(2, 6)
    const flipped = pullHandle(BOX, UNMOVED, { h: 1, v: 0 }, { x: -30, y: 30 })
    expect(flipped.scaleX).toBeCloseTo(-1, 6)
    expect(flipped.scaleY).toBe(1)
    expectPoint(at(flipped, 10, 20), 10, 20)
  })

  test('pulled from a turned box, the fixed corner still stays', () => {
    const turned = { ...UNMOVED, angle: 0.7, moveX: 4 }
    const fixed = at(turned, 10, 20)
    const pulled = pullHandle(BOX, turned, { h: 1, v: 1 }, { x: 80, y: 90 })
    expectPoint(at(pulled, 10, 20), fixed.x, fixed.y)
    expectPoint(at(pulled, 50, 40), 80, 90)
  })

  test('pulled around the middle, the middle stays', () => {
    const pulled = pullHandle(BOX, UNMOVED, { h: 1, v: 0 }, { x: 70, y: 30 }, { centered: true })
    expectPoint(at(pulled, 30, 30), 30, 30)
    expectPoint(at(pulled, 50, 30), 70, 30)
  })

  test('a box pulled flat can be pulled open again', () => {
    const flat = pullHandle(BOX, UNMOVED, { h: 1, v: 0 }, { x: 10, y: 30 })
    expect(Math.abs(flat.scaleX)).toBeGreaterThan(0)
    const open = pullHandle(BOX, flat, { h: 1, v: 0 }, { x: 50, y: 30 })
    expectPoint(at(open, 50, 30), 50, 30)
  })

  test('turning goes with the pointer, in steps of 15 degrees when asked', () => {
    const middle = { x: 30, y: 30 }
    const turned = turnBox(BOX, UNMOVED, { x: 60, y: 30 }, { x: 30, y: 60 })
    expect(turned.angle).toBeCloseTo(Math.PI / 2, 6)
    expectPoint(at(turned, middle.x, middle.y), 30, 30)
    const stepped = turnBox(BOX, UNMOVED, { x: 60, y: 30 }, { x: 60, y: 39 }, true)
    expect(stepped.angle).toBeCloseTo(Math.PI / 12, 6)
    expect(normalAngle(1.5 * Math.PI)).toBeCloseTo(-Math.PI / 2, 6)
  })

  test('flipping mirrors what is on screen, also of a turned box', () => {
    const turned = { ...UNMOVED, angle: 0.5 }
    const flipped = flipPlacement(turned, 'horizontal')
    const before = at(turned, 50, 20)
    expectPoint(at(flipped, 50, 20), 60 - before.x, before.y)
  })

  test('says which part lies under the pointer', () => {
    const screen = placementMatrix(BOX, UNMOVED)
    const reach = { reach: 4, band: 12 }
    expect(boxPartAt(BOX, screen, { x: 51, y: 41 }, reach)).toEqual({ h: 1, v: 1 })
    expect(boxPartAt(BOX, screen, { x: 20, y: 30 }, reach)).toBe('inside')
    expect(boxPartAt(BOX, screen, { x: 59, y: 30 }, reach)).toBe('turn')
    expect(boxPartAt(BOX, screen, { x: 80, y: 30 }, reach)).toBeNull()
  })
})
