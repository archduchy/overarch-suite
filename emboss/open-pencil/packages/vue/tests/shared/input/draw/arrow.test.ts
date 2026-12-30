import { afterEach, describe, expect, test } from 'bun:test'

import { createEditor, type Editor, type Tool } from '@open-pencil/core'

import { handleDrawMove, startShapeDraw } from '#vue/shared/input/draw'
import type { DragState } from '#vue/shared/input/types'

let editor: Editor

afterEach(() => editor.dispose())

function draw(tool: Tool) {
  editor.setTool(tool)
  const state: { drag: DragState | null } = { drag: null }
  startShapeDraw(100, 100, editor, (drag) => {
    state.drag = drag
  })
  const { drag } = state
  if (drag?.type !== 'draw') throw new Error('Expected drawing interaction')
  return { drag, node: () => editor.graph.getNode(drag.nodeId) }
}

/** The arrow's two ends in page coordinates, and the heads on them. */
function ends(node: ReturnType<ReturnType<typeof draw>['node']>) {
  return node?.vectorNetwork?.vertices.map((v) => ({
    x: Math.round(node.x + v.x),
    y: Math.round(node.y + v.y),
    head: v.strokeCap
  }))
}

describe('drawing an arrow', () => {
  test('runs from the press to the pointer with one head, at the pointer', () => {
    editor = createEditor()
    const { drag, node } = draw('ARROW')
    handleDrawMove(drag, 40, 160, false)
    drag.commit()
    expect(node()).toMatchObject({ type: 'VECTOR', name: 'Arrow 1' })
    expect(ends(node())).toEqual([
      { x: 100, y: 100, head: undefined },
      { x: 40, y: 160, head: 'ARROW_LINES' }
    ])
    expect(node()?.strokes).toHaveLength(1)
    expect(draw('ARROW').node()?.name).toBe('Arrow 2')
  })

  test('snaps its angle with Shift and grows both ways with Alt', () => {
    editor = createEditor()
    const snapped = draw('ARROW')
    handleDrawMove(snapped.drag, 200, 104, true)
    expect(ends(snapped.node())?.map(({ y }) => y)).toEqual([100, 100])
    const centred = draw('ARROW')
    handleDrawMove(centred.drag, 130, 120, false, true)
    expect(ends(centred.node())?.map(({ x, y }) => [x, y])).toEqual([
      [70, 80],
      [130, 120]
    ])
  })

  test('is 100 long for a click, and one undo step takes it away', () => {
    editor = createEditor()
    const { drag, node } = draw('ARROW')
    drag.commit()
    expect(ends(node())?.map(({ x }) => x)).toEqual([100, 200])
    editor.undoAction()
    expect(node()).toBeUndefined()
  })
})

describe('holding Space while drawing', () => {
  test.each(['RECTANGLE', 'ELLIPSE', 'FRAME', 'ARROW', 'LINE'] as const)(
    'moves a %s without sizing it, then sizes it again',
    (tool) => {
      editor = createEditor()
      const { drag, node } = draw(tool)
      handleDrawMove(drag, 140, 130, false)
      const sized = { width: node()?.width ?? 0, height: node()?.height ?? 0 }
      const at = { x: node()?.x ?? 0, y: node()?.y ?? 0 }

      drag.moving = true
      handleDrawMove(drag, 150, 150, false)
      expect(node()?.x).toBeCloseTo(at.x + 10)
      expect(node()?.y).toBeCloseTo(at.y + 20)
      expect(node()?.width).toBeCloseTo(sized.width)
      expect(node()?.height).toBeCloseTo(sized.height)

      drag.moving = false
      handleDrawMove(drag, 190, 150, false)
      expect(node()?.x).toBeCloseTo(at.x + 10)
      expect(node()?.width).toBeGreaterThan(sized.width)
      drag.commit()
      editor.undoAction()
      expect(node()).toBeUndefined()
    }
  )
})
