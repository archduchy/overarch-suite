import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { computed, effectScope, ref, type EffectScope } from 'vue'

import { createEditor, type Editor } from '@open-pencil/core'

import { createGridTrackActions } from '#vue/controls/layout/helpers'
import { createStrokeSideActions } from '#vue/controls/stroke/helpers'
import { beginTypedEdit } from '#vue/controls/undo-batch/typed-edit'
import { useUndoBatch } from '#vue/controls/undo-batch/use'

/** Longer than the pause that ends a batch of changes that are not typed. */
const SLOW_TYPING_MS = 350

let editor: Editor
let scope: EffectScope

beforeEach(() => {
  editor = createEditor()
  scope = effectScope()
})
afterEach(() => {
  scope.stop()
  editor.dispose()
})

function inScope<T>(run: () => T): T {
  const result = scope.run(run)
  if (result === undefined) throw new Error('Expected the control')
  return result
}

function layer() {
  return editor.graph.createNode('FRAME', editor.state.currentPageId, {
    opacity: 1,
    gridTemplateColumns: [{ sizing: 'FIXED', value: 10 }],
    borderTopWeight: 1
  })
}

/** How many undos bring `read` back to what it was at the start, at most `limit`. */
function undosTo(read: () => unknown, value: unknown, limit = 5) {
  let undos = 0
  while (undos < limit && read() !== value) {
    editor.undoAction()
    undos++
  }
  return undos
}

describe('a value typed in a field', () => {
  test('is one undo step, however slowly it is typed', async () => {
    const node = layer()
    const batch = inScope(() => useUndoBatch(editor.undo, editor.beginInteractiveEdit))
    const type = (opacity: number) => {
      batch.ensure('opacity', 'Change opacity')
      editor.updateNodeWithUndo(node.id, { opacity }, 'Change opacity')
    }
    const end = beginTypedEdit()
    type(0.2)
    await Bun.sleep(SLOW_TYPING_MS)
    type(0.25)
    end(false)
    type(0.5)
    editor.undoAction()
    expect(node.opacity).toBe(0.25)
    editor.undoAction()
    expect(node.opacity).toBe(1)
  })

  test('leaves no step when the field puts it back', () => {
    const node = layer()
    const batch = inScope(() => useUndoBatch(editor.undo, editor.beginInteractiveEdit))
    const end = beginTypedEdit()
    batch.ensure('opacity', 'Change opacity')
    editor.updateNodeWithUndo(node.id, { opacity: 0.2 }, 'Change opacity')
    end(true)
    expect(node.opacity).toBe(1)
    expect(editor.undo.canUndo).toBe(false)
  })

  test('is one step for the stroke weight of a side', () => {
    const node = layer()
    const sides = inScope(() =>
      createStrokeSideActions(editor, ref(false), useUndoBatch(editor.undo))
    )
    const end = beginTypedEdit()
    sides.updateBorderWeight('top', 2, [node])
    sides.updateBorderWeight('top', 25, [node])
    end(false)
    expect(node.borderTopWeight).toBe(25)
    expect(undosTo(() => node.borderTopWeight, 1)).toBe(1)
  })

  test('is one step for the size of a grid track', () => {
    const node = layer()
    const grid = inScope(() =>
      createGridTrackActions(
        editor,
        computed(() => node)
      )
    )
    const end = beginTypedEdit()
    grid.updateGridTrack('gridTemplateColumns', 0, { value: 2 })
    grid.updateGridTrack('gridTemplateColumns', 0, { value: 25 })
    end(false)
    expect(node.gridTemplateColumns[0].value).toBe(25)
    expect(undosTo(() => node.gridTemplateColumns[0].value, 10)).toBe(1)
  })
})
