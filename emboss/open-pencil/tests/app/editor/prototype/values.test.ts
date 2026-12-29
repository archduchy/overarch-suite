import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { actionValueFormula, startingValue, valueOnLayer } from '@/app/editor/prototype/values'

function document() {
  const graph = new SceneGraph()
  const layer = graph.createNode('FRAME', graph.getPages()[0].id, { name: 'Counter' })
  const collection = graph.createCollection('State')
  const count = graph.createVariable('count', 'FLOAT', collection.id, 2)
  const open = graph.createVariable('open', 'BOOLEAN', collection.id, false)
  const label = graph.createVariable('label', 'STRING', collection.id, 'Hi')
  return { graph, layer, collection, count, open, label }
}

describe('a value for an action', () => {
  test('can use the variable it sets', () => {
    const { graph, layer, count } = document()
    const { candidates, formula } = actionValueFormula(graph, layer.id, count)
    expect(candidates.map(({ id }) => id)).toEqual([count.id])
    const { value, resolved } = formula.parse('', '{count} + 1')
    expect(resolved).toBe(3)
    expect(formula.format(value)).toBe('{count} + 1')
  })

  test('is worked out in the modes of the layer', () => {
    const { graph, layer, collection, count } = document()
    const large = expectDefined(graph.createMode(collection.id, 'Large'), 'mode')
    count.valuesByMode[large] = 40
    graph.updateNode(layer.id, { variableModes: { [collection.id]: large } })
    const { formula } = actionValueFormula(graph, layer.id, count)
    expect(formula.parse('', '{count} * 2').resolved).toBe(80)
    expect(startingValue(graph, layer.id, count)).toBe(40)
  })

  test('is kept when it has no result yet, as a division by what is zero now', () => {
    const { graph, layer, count, label } = document()
    const { formula } = actionValueFormula(graph, layer.id, count)
    const { value, resolved } = formula.parse('', '10 / ({count} - 2)')
    expect(value).toMatchObject({ expression: 'FORMULA' })
    expect(resolved).toBeUndefined()
    expect(valueOnLayer(graph, layer.id, { aliasId: 'gone' })).toBeUndefined()
    expect(startingValue(graph, layer.id, { ...label, id: 'gone' })).toBe('')
  })

  test('must be of the type that is set', () => {
    const { graph, layer, count, label } = document()
    expect(() => actionValueFormula(graph, layer.id, count).formula.parse('', '{label}')).toThrow()
    expect(() => actionValueFormula(graph, layer.id, label).formula.parse('', '{count}')).toThrow()
  })

  test('for a condition is true or false', () => {
    const { graph, layer } = document()
    const condition = { name: 'Conditional', type: 'BOOLEAN' as const, collectionId: '' }
    const { formula } = actionValueFormula(graph, layer.id, condition)
    expect(formula.parse('', '{count} >= 2 and not {open}').resolved).toBe(true)
    expect(() => formula.parse('', '{count}')).toThrow()
  })
})
