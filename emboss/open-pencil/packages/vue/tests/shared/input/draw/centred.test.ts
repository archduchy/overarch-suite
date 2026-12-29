import { afterEach, describe, expect, test } from 'bun:test'

import { createEditor, type Editor, type Tool } from '@open-pencil/core'

import { refreshBoxDrag } from '#vue/canvas/pointer/drag'
import { handleDrawMove, startShapeDraw } from '#vue/shared/input/draw'
import type { DragState } from '#vue/shared/input/types'

let editor: Editor

afterEach(() => editor.dispose())

function draw(tool: Tool) {
  editor = createEditor()
  editor.setTool(tool)
  const state: { drag: DragState | null } = { drag: null }
  startShapeDraw(100, 100, editor, (drag) => {
    state.drag = drag
  })
  const { drag } = state
  if (drag?.type !== 'draw') throw new Error('Expected drawing interaction')
  return { drag, node: () => editor.graph.getNode(drag.nodeId) }
}

/** An Alt key event, telling whether the browser's own action was stopped. */
function alt(altKey: boolean) {
  const event = {
    key: 'Alt',
    altKey,
    shiftKey: false,
    ctrlKey: false,
    repeat: false,
    prevented: false,
    preventDefault() {
      event.prevented = true
    }
  }
  return event
}

describe('drawing with Alt', () => {
  test.each([
    [130, 120],
    [70, 80]
  ])('grows the shape around the press, drawn to %d, %d', (cx, cy) => {
    const { drag, node } = draw('RECTANGLE')
    handleDrawMove(drag, cx, cy, false, true)
    drag.commit()
    expect(node()).toMatchObject({ x: 70, y: 80, width: 60, height: 40 })
  })

  test('draws a square around the press with Shift too', () => {
    const { drag, node } = draw('ELLIPSE')
    handleDrawMove(drag, 130, 110, true, true)
    drag.commit()
    expect(node()).toMatchObject({ x: 70, y: 70, width: 60, height: 60 })
  })

  test('draws a line both ways from the press', () => {
    const { drag, node } = draw('LINE')
    handleDrawMove(drag, 130, 140, false, true)
    drag.commit()
    const line = node()
    expect(line?.x).toBeCloseTo(70)
    expect(line?.y).toBeCloseTo(60)
    expect(line?.width).toBeCloseTo(100)
    expect(line?.rotation).toBeCloseTo(53.13)
  })

  test('counts at once when Alt goes down or up, and keeps the key from the browser', () => {
    const { drag, node } = draw('RECTANGLE')
    const pointer = { cx: 130, cy: 120 }
    handleDrawMove(drag, pointer.cx, pointer.cy, false)
    const down = alt(true)
    refreshBoxDrag(drag, pointer, down, editor)
    expect(node()).toMatchObject({ x: 70, y: 80, width: 60, height: 40 })
    expect(down.prevented).toBe(true)
    refreshBoxDrag(drag, pointer, alt(false), editor)
    expect(node()).toMatchObject({ x: 100, y: 100, width: 30, height: 20 })
    const idle = alt(true)
    refreshBoxDrag(null, pointer, idle, editor)
    expect(idle.prevented).toBe(false)
    drag.cancel()
  })
})
