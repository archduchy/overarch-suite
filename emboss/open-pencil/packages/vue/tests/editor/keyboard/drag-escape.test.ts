import { afterEach, describe, expect, test } from 'bun:test'

import { effectScope, ref, type EffectScope, type Ref } from 'vue'

import type { Editor } from '@open-pencil/core'

import { useDragEscape } from '#vue/canvas/pointer/escape'
import type { DragState } from '#vue/shared/input/types'
import { startCutDrag, startLassoDrag, startWidthDrag } from '#vue/shared/input/vector/tools'

import { mountKeyboard, press, useKeyboardWindow } from './mounted'

useKeyboardWindow()

let scope: EffectScope | null = null
afterEach(() => {
  scope?.stop()
  scope = null
})

const STILL = { x: 0, y: 0 }
const NO_KEYS = { altKey: false, shiftKey: false, ctrlKey: false, metaKey: false }
const at = (x: number, y: number) => ({ cx: x, cy: y, sx: x, sy: y })

/** A line open for editing, under the keyboard and then a canvas, which hears each key second. */
function openLine() {
  const editor = mountKeyboard()
  const line = editor.graph.createNode('VECTOR', editor.state.currentPageId, {
    width: 100,
    height: 0,
    strokes: [
      {
        type: 'SOLID',
        color: { r: 0, g: 0, b: 0, a: 1 },
        opacity: 1,
        visible: true,
        weight: 40,
        align: 'CENTER'
      }
    ],
    vectorNetwork: {
      vertices: [STILL, { x: 100, y: 0 }],
      segments: [{ start: 0, end: 1, tangentStart: STILL, tangentEnd: STILL }],
      regions: []
    }
  })
  editor.enterNodeEditMode(line.id)
  const drag: Ref<DragState | null> = ref(null)
  const canceled: string[] = []
  scope = effectScope()
  scope.run(() =>
    useDragEscape(editor, {
      target: ref<Window | null>(null),
      drag,
      isEnabled: () => true,
      cancel: () => {
        const taken = drag.value
        drag.value = null
        if (taken?.type === 'vector-tool') taken.cancel()
        canceled.push(taken?.type ?? 'none')
      }
    })
  )
  return { editor, drag, canceled, setDrag: (started: DragState) => (drag.value = started) }
}

describe('Escape during a drag on an open path', () => {
  test.each([
    [
      'VARIABLE_WIDTH',
      (editor: Editor, set: (drag: DragState) => void) =>
        startWidthDrag(at(50, 0), NO_KEYS, editor, set)
    ],
    [
      'CUT',
      (editor: Editor, set: (drag: DragState) => void) => startCutDrag(at(50, -20), editor, set)
    ],
    [
      'LASSO',
      (editor: Editor, set: (drag: DragState) => void) =>
        startLassoDrag(at(50, -20), false, editor, set)
    ]
  ] as const)('gives up a %s drag, then the tool, then the path', (tool, start) => {
    const { editor, drag, canceled, setDrag } = openLine()
    editor.setTool(tool)
    start(editor, setDrag)
    expect(drag.value?.type).toBe('vector-tool')
    press('Escape')
    expect([editor.state.activeTool, drag.value, canceled]).toEqual([tool, null, ['vector-tool']])
    expect(editor.state.nodeEditState?.widthPoints).toEqual([])
    press('Escape')
    expect(editor.state.activeTool).toBe('SELECT')
    expect(editor.state.nodeEditState).toBeTruthy()
    press('Escape')
    expect(editor.state.nodeEditState).toBeNull()
  })

  test('leaves a marquee going and the path open', () => {
    const { editor, drag, canceled, setDrag } = openLine()
    setDrag({ type: 'edit-marquee', startX: 0, startY: 0 } as DragState)
    press('Escape')
    expect([drag.value?.type, canceled]).toEqual(['edit-marquee', []])
    expect(editor.state.nodeEditState).toBeTruthy()
  })

  test('is the keyboard’s again once the canvas is gone', () => {
    const { editor, setDrag } = openLine()
    editor.setTool('CUT')
    startCutDrag(at(50, -20), editor, setDrag)
    scope?.stop()
    press('Escape')
    expect(editor.state.activeTool).toBe('SELECT')
  })
})
