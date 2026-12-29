import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'

const RED = [
  { type: 'SOLID' as const, color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }
]

function setup() {
  const editor = createEditor()
  const { graph } = editor
  const page = graph.getPages()[0].id
  const card = (name: string) => graph.createNode('FRAME', page, { name, fills: [] })
  return { editor, graph, page, card }
}

function selected(editor: ReturnType<typeof createEditor>) {
  return [...editor.state.selectedIds].sort()
}

describe('select all with same', () => {
  test('matches fill and font across nesting, leaving out hidden, locked and other values', () => {
    const { editor, graph, card } = setup()
    const frame = card('Card')
    const source = graph.createNode('RECTANGLE', frame.id, { fills: RED })
    const match = graph.createNode('ELLIPSE', card('Other').id, { fills: RED })
    graph.createNode('RECTANGLE', frame.id, { fills: RED, visible: false })
    graph.createNode('RECTANGLE', frame.id, { fills: RED, locked: true })
    graph.createNode('RECTANGLE', frame.id, { fills: [] })

    editor.select([source.id])
    editor.selectSame('fill')
    expect(selected(editor)).toEqual([source.id, match.id].sort())
    expect(editor.canSelectSame('font')).toBe(false)

    const text = graph.createNode('TEXT', frame.id, { fontFamily: 'Inter', fontSize: 12 })
    const bigger = graph.createNode('TEXT', frame.id, { fontFamily: 'Inter', fontSize: 30 })
    editor.select([text.id])
    editor.selectSame('textProperties')
    expect(selected(editor)).toEqual([text.id])
    editor.selectSame('font')
    expect(selected(editor)).toEqual([text.id, bigger.id].sort())
  })

  test('matches instances of the same component', () => {
    const { editor, graph, page, card } = setup()
    const component = graph.createNode('COMPONENT', page, { name: 'Button' })
    const first = graph.createInstance(component.id, page)
    const second = graph.createInstance(component.id, card('Holder').id)
    if (!first || !second) throw new Error('instance not created')

    editor.select([first.id])
    editor.selectSame('instance')
    expect(selected(editor)).toEqual([first.id, second.id].sort())
  })

  test('selects matching layers in sibling frames by name and place', () => {
    const { editor, graph, card } = setup()
    const layers = ['A', 'B', 'C'].map((name) => {
      const frame = card(name)
      const first = graph.createNode('RECTANGLE', frame.id, { name: 'Icon' })
      const second = graph.createNode('RECTANGLE', frame.id, { name: 'Icon' })
      return { first, second }
    })

    editor.select([layers[0].second.id])
    editor.selectMatchingLayers()
    expect(selected(editor)).toEqual(layers.map((layer) => layer.second.id).sort())
  })
})
