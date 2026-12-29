import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import type { LayerRow } from '@open-pencil/vue/primitives/LayerTree'

import { createLayerSweep, rowAt } from '@/components/LayerTree/sweep'

function row(id: string, level = 1, hasChildren = false): LayerRow {
  return {
    level,
    hasChildren,
    node: { id, name: id, type: 'FRAME', layoutMode: 'NONE', visible: true, locked: false }
  }
}

/** Five layers listed in order, the third one hidden and locked. */
function fiveLayers() {
  const editor = createEditor()
  const layers = Array.from({ length: 5 }, (_, i) =>
    editor.graph.createNode('RECTANGLE', editor.state.currentPageId, {
      visible: i !== 2,
      locked: i === 2
    })
  )
  editor.undo.clear()
  const rows = layers.map((layer) => row(layer.id))
  const at = (index: number, pinned = false) => ({ index, pinned })
  return {
    editor,
    layers,
    rows,
    at,
    shown: () => layers.map((layer) => layer.visible),
    locked: () => layers.map((layer) => layer.locked)
  }
}

describe('createLayerSweep', () => {
  test("gives every row passed the first one's new state, rows a quick pull skips too", () => {
    const { editor, layers, rows, at, shown } = fiveLayers()
    const sweep = createLayerSweep(editor, 'visibility', at(0), layers[0].id)
    sweep.reach(rows, at(1))
    sweep.reach(rows, at(3))
    expect(shown()).toEqual([false, false, false, false, true])
    editor.undoAction()
    expect(shown()).toEqual([true, true, false, true, true])
    expect(editor.undo.canUndo).toBe(false)
    editor.redoAction()
    expect(shown()).toEqual([false, false, false, false, true])
  })

  test('works upwards and on locks', () => {
    const { editor, layers, rows, at, locked } = fiveLayers()
    const sweep = createLayerSweep(editor, 'lock', at(2), layers[2].id)
    sweep.reach(rows, at(0))
    expect(locked()).toEqual([false, false, false, false, false])
    editor.undoAction()
    const other = createLayerSweep(editor, 'lock', at(4), layers[4].id)
    other.reach(rows, at(1))
    expect(locked()).toEqual([false, true, true, true, true])
    editor.undoAction()
    expect(locked()).toEqual([false, false, true, false, false])
  })

  test('changes nothing on its own row, which is left to the click', () => {
    const { editor, layers, rows, at, shown } = fiveLayers()
    const sweep = createLayerSweep(editor, 'visibility', at(1), layers[1].id)
    sweep.reach(rows, at(1))
    expect([sweep.moved(), editor.undo.canUndo]).toEqual([false, false])
    expect(shown()).toEqual([true, true, false, true, true])
  })

  test('two pulls are two undo steps', () => {
    const { editor, layers, rows, at, shown } = fiveLayers()
    createLayerSweep(editor, 'visibility', at(0), layers[0].id).reach(rows, at(1))
    createLayerSweep(editor, 'visibility', at(3), layers[3].id).reach(rows, at(4))
    editor.undoAction()
    expect(shown()).toEqual([false, false, false, true, true])
  })

  test('from the pinned row, leaves the rows scrolled away behind it alone', () => {
    const { editor, layers, rows, at, shown } = fiveLayers()
    const sweep = createLayerSweep(editor, 'visibility', at(0, true), layers[0].id)
    sweep.reach(rows, at(3))
    expect(shown()).toEqual([false, true, false, false, true])
  })
})

describe('rowAt', () => {
  const rows = [row('a', 1, true), row('b', 2), row('c', 2), row('d', 2), row('e', 2)]
  const list = { scrollTop: 0, rowHeight: 20, height: 60 }

  test('finds the row under the pointer, the nearest one in view past an end', () => {
    expect(rowAt(rows, 25, list)).toEqual({ index: 1, pinned: false })
    expect(rowAt(rows, -500, list)).toEqual({ index: 0, pinned: false })
    expect(rowAt(rows, 500, list)).toEqual({ index: 2, pinned: false })
    expect(rowAt(rows, 55, { ...list, height: 400 })).toEqual({ index: 2, pinned: false })
    expect(rowAt(rows, 390, { ...list, height: 400 })).toEqual({ index: 4, pinned: false })
    expect(rowAt([], 10, list)).toBeNull()
  })

  test('tells the pinned row from the one hidden behind it', () => {
    const scrolled = { ...list, scrollTop: 40 }
    expect(rowAt(rows, 10, scrolled)).toEqual({ index: 0, pinned: true })
    expect(rowAt(rows, 30, scrolled)).toEqual({ index: 3, pinned: false })
  })
})
