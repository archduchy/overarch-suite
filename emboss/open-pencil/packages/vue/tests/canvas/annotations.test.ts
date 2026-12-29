import { afterEach, describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { expectDefined } from '@open-pencil/test-support/assert'
import { asDouble } from '@open-pencil/test-support/doubles'

import { annotateTool, measureTool } from '#vue/canvas/annotations/tools'
import type { CanvasToolContext, CanvasToolPointer } from '#vue/canvas/tools/registry'
import type { DragState } from '#vue/shared/input/types'

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

/** Two layers side by side, 60 apart, and a pointer in canvas units. */
function setup() {
  const editor = createEditor()
  cleanups.push(() => editor.dispose())
  const pageId = editor.state.currentPageId
  const left = editor.graph.createNode('RECTANGLE', pageId, { width: 100, height: 100 })
  const right = editor.graph.createNode('RECTANGLE', pageId, { x: 160, width: 100, height: 100 })
  let drag: DragState | null = null
  const context = asDouble<CanvasToolContext>({
    editor,
    setDrag: (next: DragState | null) => {
      drag = next
    },
    hitFns: {
      hitTestLayer: (x: number, y: number) =>
        [left, right]
          .map(({ id }) => expectDefined(editor.graph.getNode(id), 'layer'))
          .find((node) => x >= node.x && x <= node.x + 100 && y >= 0 && y <= 100) ?? null,
      hitTestFrameTitle: () => null,
      hitTestComponentLabel: () => null
    }
  })
  const at = (cx: number, cy: number) =>
    asDouble<CanvasToolPointer>({
      event: { button: 0, preventDefault: () => undefined },
      cx,
      cy,
      sx: cx,
      sy: cy
    })
  const measurements = () => editor.graph.getNode(pageId)?.measurements ?? []
  const measuring = () => {
    if (drag?.type !== 'measure') throw new Error('Expected a measure drag')
    return drag
  }
  return { editor, left, right, context, at, measurements, measuring }
}

describe('Annotate tool', () => {
  test('a click opens a new note on the layer and goes back to Move', () => {
    const { editor, left, context, at } = setup()
    editor.setTool('ANNOTATE')
    annotateTool.press(at(50, 50), context)
    expect(editor.state.annotations.open).toEqual({
      kind: 'annotation',
      nodeId: left.id,
      index: null
    })
    expect(editor.state.activeTool).toBe('SELECT')
    expect([...editor.state.selectedIds]).toEqual([left.id])
    // Nothing is saved until the note says something.
    expect(editor.graph.getNode(left.id)?.annotations).toEqual([])
  })

  test('a locked layer takes no note', () => {
    const { editor, left, context, at } = setup()
    editor.graph.updateNode(left.id, { locked: true })
    editor.setTool('ANNOTATE')
    annotateTool.press(at(50, 50), context)
    expect(editor.state.annotations.open).toBeNull()
  })
})

describe('Measure tool', () => {
  test('a drag from one edge to another saves the distance', () => {
    const { editor, left, right, context, at, measurements, measuring } = setup()
    editor.setTool('MEASURE')
    measureTool.press(at(95, 50), context)
    measuring().move(165, 50)
    measuring().commit()
    expect(measurements()).toEqual([
      expect.objectContaining({
        start: { nodeId: left.id, side: 'RIGHT' },
        end: { nodeId: right.id, side: 'LEFT' }
      })
    ])
    expect(editor.state.annotations.draft).toBeNull()
    editor.undoAction()
    expect(measurements()).toEqual([])
  })

  test('two clicks do the same, and leaving the tool drops one half placed', () => {
    const { editor, context, at, measurements, measuring } = setup()
    editor.setTool('MEASURE')
    measureTool.press(at(95, 50), context)
    measuring().commit()
    expect(measurements()).toEqual([])
    measureTool.press(at(165, 50), context)
    expect(measurements()).toHaveLength(1)

    measureTool.press(at(95, 50), context)
    editor.setTool('SELECT')
    expect(editor.state.annotations.draft).toBeNull()
    expect(measurements()).toHaveLength(1)
  })
})
