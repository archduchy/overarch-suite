import { expect, test } from 'bun:test'

import { SceneGraph, type VariableValue } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { reconcileVariableBindings } from '@open-pencil/scene-graph/variables'

const LONG = 'long '.repeat(10_000)
const BLACK: Color = { r: 0, g: 0, b: 0, a: 1 }

/** The layers of a document bound to variables whose values came with more than belongs to them. */
function bindTo(type: 'COLOR' | 'STRING', value: VariableValue, fields: readonly string[]) {
  const graph = new SceneGraph()
  const collection = graph.createCollection('Brand')
  const start = type === 'COLOR' ? BLACK : 'Inter'
  const variable = graph.createVariable('one', type, collection.id, start)
  const node = graph.createNode('TEXT', graph.getPages()[0].id, {
    text: 'Text',
    fills: [{ type: 'SOLID', color: BLACK, opacity: 1, visible: true }],
    effects: [
      {
        type: 'DROP_SHADOW',
        color: BLACK,
        offset: { x: 0, y: 1 },
        radius: 1,
        spread: 0,
        visible: true
      }
    ]
  })
  for (const field of fields) graph.bindVariable(node.id, field, variable.id)
  variable.valuesByMode[collection.defaultModeId] = value
  reconcileVariableBindings(graph, { variables: [variable.id] })
  return JSON.stringify(graph.getNode(node.id))
}

test('a color gives the layers bound to it nothing but its color', () => {
  const color: Color = { r: 1, g: 0.5, b: 0.25, a: 1 }
  Object.assign(color, { note: LONG })
  const text = bindTo('COLOR', color, ['fills/0/color', 'effects/0/color'])
  expect(text.split('"g":0.5').length - 1).toBe(2)
  expect(text).not.toContain('note')
})

test('a text too long for the name of a font is none', () => {
  const text = bindTo('STRING', LONG, ['fontFamily', 'fontStyle'])
  expect(text).not.toContain('long long')
})
