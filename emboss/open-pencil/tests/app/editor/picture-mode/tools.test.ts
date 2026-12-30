import { afterEach, describe, expect, test } from 'bun:test'

import { pickGroup, pickTool } from '@/app/editor/picture-mode/actions'
import { startGesture } from '@/app/editor/picture-mode/gesture'
import { changeSelection, invertSelection, selectAll } from '@/app/editor/picture-mode/selection'
import { pictureSettings } from '@/app/editor/picture-mode/settings'
import {
  cancelTransform,
  commitTransform,
  flipTransform,
  nudgePixels,
  startTransform,
  turnTransform
} from '@/app/editor/picture-mode/transform'

import {
  ALT,
  BLUE,
  CLEAR,
  drag,
  GREEN,
  labels,
  NONE,
  openHalves,
  RED,
  settled,
  SHIFT
} from '#tests/helpers/picture-mode/session'
import { clearToasts } from '#tests/helpers/toasts'

afterEach(clearToasts)

/** A hard red tip of 6 pixels. */
function redBrush() {
  pictureSettings.front = [255, 0, 0]
  Object.assign(pictureSettings.brush, { size: 6, hardness: 1 })
}

describe('painting', () => {
  test('a stroke is one step that undo and redo take back and bring', async () => {
    const { store, mode, session } = await openHalves()
    redBrush()
    drag(mode, 'brush', [
      [10, 10],
      [50, 10]
    ])
    expect(session.colorAt(30, 10)).toEqual(RED)
    expect(session.colorAt(30, 20)).toEqual(BLUE)
    expect(labels(store)).toHaveLength(1)
    store.undoAction()
    expect(session.colorAt(30, 10)).toEqual(BLUE)
    store.redoAction()
    expect(session.colorAt(30, 10)).toEqual(RED)
  })

  test('Shift draws on from where the last stroke ended, in a straight line', async () => {
    const { mode, session } = await openHalves()
    redBrush()
    drag(mode, 'brush', [[10, 10]])
    drag(mode, 'brush', [[50, 30]], SHIFT)
    expect(session.colorAt(30, 20)).toEqual(RED)
    expect(session.colorAt(30, 28)).toEqual(BLUE)
  })

  test('Shift held during a stroke keeps it level', async () => {
    const { mode, session } = await openHalves()
    redBrush()
    mode.strokeEnd = null
    drag(
      mode,
      'brush',
      [
        [10, 10],
        [30, 13],
        [50, 24]
      ],
      SHIFT
    )
    expect(session.colorAt(50, 10)).toEqual(RED)
    expect(session.colorAt(50, 24)).toEqual(GREEN)
  })

  test('a stroke taken back leaves neither pixels nor a step', async () => {
    const { store, mode, session } = await openHalves()
    redBrush()
    mode.tool = 'brush'
    const press = { x: 20, y: 20, pressure: 1 }
    const gesture = startGesture({
      mode,
      point: press,
      keys: NONE,
      scale: 1,
      matrix: [1, 0, 0, 1, 0, 0],
      at: press
    })
    gesture?.move([{ x: 40, y: 20, pressure: 1 }], NONE)
    expect(session.colorAt(25, 20)).toEqual(RED)
    gesture?.cancel()
    expect(session.colorAt(25, 20)).toEqual(BLUE)
    expect(labels(store)).toEqual([])
  })

  test('the eraser makes pixels see-through, and the pencil draws single ones', async () => {
    const { mode, session } = await openHalves()
    Object.assign(pictureSettings.eraser, { size: 6, hardness: 1 })
    drag(mode, 'eraser', [[10, 10]])
    expect(session.colorAt(10, 10)[3]).toBe(0)
    pictureSettings.front = [255, 0, 0]
    drag(mode, 'pencil', [[20.5, 20.5]])
    expect(session.colorAt(20, 20)).toEqual(RED)
    expect(session.colorAt(21, 20)).toEqual(BLUE)
    expect(session.colorAt(19, 20)).toEqual(BLUE)
  })

  test('Alt picks the color under the pointer instead of painting', async () => {
    const { store, mode } = await openHalves()
    drag(mode, 'brush', [[50, 10]], ALT)
    expect(pictureSettings.front).toEqual([0, 255, 0])
    drag(mode, 'eyedropper', [[10, 10]], ALT)
    expect(pictureSettings.back).toEqual([0, 0, 255])
    // Nothing to pick where the picture is see-through.
    drag(mode, 'eyedropper', [[10, 60]])
    expect(pictureSettings.front).toEqual([0, 255, 0])
    expect(labels(store)).toEqual([])
  })
})

describe('selecting', () => {
  test('painting stays inside the selection', async () => {
    const { mode, session } = await openHalves()
    redBrush()
    drag(mode, 'rectangle', [
      [10, 5],
      [20, 15]
    ])
    drag(mode, 'brush', [
      [5, 10],
      [40, 10]
    ])
    expect(session.colorAt(9, 10)).toEqual(BLUE)
    expect(session.colorAt(10, 10)).toEqual(RED)
    expect(session.colorAt(19, 10)).toEqual(RED)
    expect(session.colorAt(20, 10)).toEqual(BLUE)
  })

  test('selections are added to, cut and overlapped', async () => {
    const { mode, session } = await openHalves()
    const at = (x: number, y: number) => session.selection?.at(x, y) ?? 0
    const box = (x: number, keys = NONE) =>
      drag(
        mode,
        'rectangle',
        [
          [x, 0],
          [x + 10, 10]
        ],
        keys
      )
    box(0)
    box(20, SHIFT)
    expect([at(5, 5), at(15, 5), at(25, 5)]).toEqual([255, 0, 255])
    box(5, ALT)
    expect([at(2, 5), at(7, 5), at(25, 5)]).toEqual([255, 0, 255])
    box(20, { shift: true, alt: true })
    expect([at(2, 5), at(25, 5)]).toEqual([0, 255])
    // A click beside it lets go of it.
    drag(mode, 'rectangle', [[60, 60]])
    expect(session.selection).toBeNull()
  })

  test('each shape selects what it goes round', async () => {
    const { mode, session } = await openHalves()
    const at = (x: number, y: number) => session.selection?.at(x, y) ?? 0
    drag(mode, 'ellipse', [
      [10, 10],
      [30, 30]
    ])
    expect([at(20, 20), at(11, 11)]).toEqual([255, 0])
    drag(mode, 'lasso', [
      [10, 10],
      [30, 10],
      [30, 30]
    ])
    expect([at(28, 14), at(12, 28)]).toEqual([255, 0])
    for (const corner of [
      [40, 10],
      [60, 10],
      [60, 30],
      [40, 10]
    ] as const) {
      drag(mode, 'polygon', [corner])
    }
    expect(mode.polygon).toBeNull()
    expect([at(57, 14), at(42, 28), at(28, 14)]).toEqual([255, 0, 0])
  })

  test('the wand takes what is joined, the color range all of that color', async () => {
    const { mode, session } = await openHalves()
    const at = (x: number, y: number) => session.selection?.at(x, y) ?? 0
    pictureSettings.front = [0, 0, 255]
    Object.assign(pictureSettings.pencil, { size: 4 })
    drag(mode, 'pencil', [[50, 20]])
    drag(mode, 'wand', [[10, 10]])
    expect([at(5, 30), at(50, 20), at(40, 10)]).toEqual([255, 0, 0])
    drag(mode, 'range', [[10, 10]])
    expect([at(5, 30), at(50, 20), at(40, 10)]).toEqual([255, 255, 0])
  })

  test('turned round, grown and shrunk', async () => {
    const { store, mode, session } = await openHalves()
    const at = (x: number, y: number) => session.selection?.at(x, y) ?? 0
    drag(mode, 'rectangle', [
      [20, 20],
      [40, 40]
    ])
    changeSelection(mode, 'grow', 3)
    expect([at(18, 30), at(15, 30)]).toEqual([255, 0])
    changeSelection(mode, 'shrink', 6)
    expect([at(24, 30), at(21, 30)]).toEqual([255, 0])
    changeSelection(mode, 'feather', 4)
    expect(at(22, 30)).toBeGreaterThan(0)
    expect(at(22, 30)).toBeLessThan(255)
    selectAll(mode)
    drag(
      mode,
      'rectangle',
      [
        [0, 0],
        [10, 10]
      ],
      ALT
    )
    invertSelection(mode)
    expect([at(5, 5), at(30, 30)]).toEqual([255, 0])
    // Selecting goes through the one history as well.
    store.undoAction()
    expect([at(5, 5), at(30, 30)]).toEqual([0, 255])
  })
})

describe('filling', () => {
  test('the bucket fills what is joined, and a gradient goes from one color to the other', async () => {
    const { store, mode, session } = await openHalves()
    pictureSettings.front = [255, 0, 0]
    drag(mode, 'bucket', [[10, 10]])
    await settled(mode)
    expect(session.colorAt(2, 40)).toEqual(RED)
    expect(session.colorAt(40, 10)).toEqual(GREEN)
    drag(mode, 'gradient', [
      [0, 10],
      [64, 10]
    ])
    await settled(mode)
    expect(session.colorAt(0, 60)[0]).toBe(255)
    expect(session.colorAt(0, 60)[1]).toBeLessThan(6)
    expect(session.colorAt(63, 60)[1]).toBeGreaterThan(249)
    expect(labels(store)).toHaveLength(2)
  })

  test('a press beside the picture fills nothing', async () => {
    const { store, mode } = await openHalves()
    drag(mode, 'bucket', [[-4, 10]])
    await settled(mode)
    expect(labels(store)).toEqual([])
  })
})

describe('moving and changing pixels', () => {
  test('the move tool takes the selected pixels along, or with Alt a copy', async () => {
    const { store, mode, session } = await openHalves()
    drag(mode, 'rectangle', [
      [10, 10],
      [20, 20]
    ])
    drag(mode, 'move', [
      [15, 15],
      [45, 17]
    ])
    expect(session.colorAt(15, 15)).toEqual(CLEAR)
    expect(session.colorAt(45, 17)).toEqual(BLUE)
    expect(session.selection?.at(45, 17)).toBe(255)
    drag(
      mode,
      'move',
      [
        [45, 17],
        [45, 40]
      ],
      ALT
    )
    expect(session.colorAt(45, 17)).toEqual(BLUE)
    expect(session.colorAt(45, 40)).toEqual(BLUE)
    expect(labels(store)).toHaveLength(3)
  })

  test('arrows move by whole pixels', async () => {
    const { mode, session } = await openHalves()
    drag(mode, 'rectangle', [
      [28, 10],
      [32, 20]
    ])
    nudgePixels(mode, 10, 0)
    expect(session.colorAt(38, 15)).toEqual(BLUE)
    expect(session.colorAt(41, 15)).toEqual(BLUE)
    expect(session.colorAt(42, 15)).toEqual(GREEN)
    expect(mode.transform).toBeNull()
  })

  test('flipped pixels swap sides, and four quarter turns change nothing', async () => {
    const { store, mode, session } = await openHalves()
    drag(mode, 'rectangle', [
      [22, 10],
      [42, 20]
    ])
    startTransform(mode, { how: 'hard' })
    flipTransform(mode, 'horizontal')
    commitTransform(mode)
    expect(session.colorAt(25, 15)).toEqual(GREEN)
    expect(session.colorAt(38, 15)).toEqual(BLUE)
    const before = session.grid.toRgba()
    startTransform(mode, { how: 'hard' })
    for (let turn = 0; turn < 4; turn++) turnTransform(mode, 1)
    commitTransform(mode)
    expect(session.grid.toRgba()).toEqual(before)
    expect(labels(store)).toHaveLength(2)
  })

  test('given up, everything lies where it was', async () => {
    const { store, mode, session } = await openHalves()
    const before = session.grid.toRgba()
    startTransform(mode)
    turnTransform(mode, 1)
    cancelTransform(mode)
    expect(session.grid.toRgba()).toEqual(before)
    expect(labels(store)).toEqual([])
  })

  test('undo with pixels lifted puts them back and takes the box away', async () => {
    const { store, mode, session } = await openHalves()
    redBrush()
    drag(mode, 'brush', [[10, 10]])
    startTransform(mode)
    store.undoAction()
    expect(mode.transform).toBeNull()
    expect(session.drawing).toBe(false)
  })
})

describe('taking a tool', () => {
  test('a group remembers its tool, and Shift goes on to the next', async () => {
    const { mode } = await openHalves()
    pickGroup(mode, 1)
    expect(mode.tool).toBe('rectangle')
    pickGroup(mode, 1, true)
    expect(mode.tool).toBe('ellipse')
    pickTool(mode, 'brush')
    pickGroup(mode, 1)
    expect(mode.tool).toBe('ellipse')
  })

  test('another tool puts lifted pixels down', async () => {
    const { store, mode, session } = await openHalves()
    startTransform(mode, { how: 'hard' })
    flipTransform(mode, 'horizontal')
    pickTool(mode, 'brush')
    expect(mode.transform).toBeNull()
    expect(session.colorAt(5, 5)).toEqual(GREEN)
    expect(labels(store)).toHaveLength(1)
  })
})
