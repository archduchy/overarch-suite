import { describe, expect, test } from 'bun:test'

import { effectScope } from 'vue'

import { createEditor } from '@open-pencil/core'

import { createAdvancedLayoutActions } from '#vue/controls/layout/advanced'
import { createSelectedNodeState } from '#vue/editor/selection-state/nodes'

describe('auto layout settings', () => {
  function setup() {
    const editor = createEditor()
    const frame = editor.graph.createNode('FRAME', editor.state.currentPageId, {
      layoutMode: 'HORIZONTAL',
      layoutWrap: 'WRAP'
    })
    editor.select([frame.id])
    const actions = effectScope().run(() =>
      createAdvancedLayoutActions({ editor, node: createSelectedNodeState(editor).node })
    )
    if (!actions) throw new Error('Expected layout actions')
    const read = () => {
      const node = editor.graph.getNode(frame.id)
      if (!node) throw new Error('Expected the frame')
      return node
    }
    return { editor, actions, read }
  }

  test('each setting is one undo step', () => {
    const { editor, actions, read } = setup()
    const cases = [
      [() => actions.setStrokesIncluded(true), 'strokesIncludedInLayout', true],
      [() => actions.setFirstOnTop(true), 'itemReverseZIndex', true],
      [() => actions.setBaselineAlign(true), 'counterAxisAlign', 'BASELINE'],
      [() => actions.setRowsAuto(true), 'counterAxisAlignContent', 'SPACE_BETWEEN']
    ] as const
    for (const [change, field, value] of cases) {
      const before = read()[field]
      change()
      expect(read()[field]).toBe(value)
      editor.undoAction()
      expect(read()[field]).toBe(before)
    }
  })
})
