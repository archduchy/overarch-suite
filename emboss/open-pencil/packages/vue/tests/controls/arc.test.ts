import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'

import { arcFieldChanges, arcFieldValue } from '#vue/controls/appearance/arc'

function ellipse() {
  const editor = createEditor()
  const node = editor.graph.createNode('ELLIPSE', editor.state.currentPageId, {
    width: 100,
    height: 100
  })
  const set = (field: 'start' | 'sweep' | 'ratio', value: number) => {
    editor.updateNodeWithUndo(node.id, arcFieldChanges(read(), field, value), 'Change arc')
  }
  const read = () => {
    const current = editor.graph.getNode(node.id)
    if (!current) throw new Error('Expected the ellipse')
    return current
  }
  const values = () => (['start', 'sweep', 'ratio'] as const).map((f) => arcFieldValue(read(), f))
  return { set, values }
}

describe('arc fields', () => {
  test('a whole ellipse reads 0°, 100% and 0%', () => {
    expect(ellipse().values()).toEqual([0, 100, 0])
  })

  test('a new start turns the arc and keeps its sweep', () => {
    const { set, values } = ellipse()
    set('sweep', 25)
    set('start', -90)
    set('ratio', 50)
    expect(values()).toEqual([270, 25, 50])
  })

  test('values stay in range', () => {
    const { set, values } = ellipse()
    set('sweep', 400)
    set('ratio', -5)
    expect(values()).toEqual([0, 100, 0])
  })
})
