import { describe, expect, setDefaultTimeout, test } from 'bun:test'

import { layerNamed } from '#core-tests/helpers/fig/patch'
import { saveTwice, WAYS } from '#core-tests/helpers/fig/resave'

import type { SceneGraph, VariableValue } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

setDefaultTimeout(60_000)

const kept = (value: unknown) => ({
  expression: 'UNSUPPORTED',
  function: 'X',
  value,
  references: [],
  modes: []
})

/** Adds a collection of two modes, with a number that has a value in each. */
function addSizes(graph: SceneGraph) {
  const sizes = graph.createCollection('Sizes')
  const large = expectDefined(graph.createMode(sizes.id, 'Large'), 'mode')
  const gap = graph.createVariable('gap', 'FLOAT', sizes.id, 1)
  gap.valuesByMode[large] = 2
  return { sizes, small: sizes.defaultModeId, large, gap }
}

function variableNamed(graph: SceneGraph, name: string) {
  const found = [...graph.variables.values()].filter((variable) => variable.name === name)
  expect(found.map((variable) => variable.name)).toEqual([name])
  return found[0]
}

/** A variable's values in the order of its collection's modes. */
function valuesOf(graph: SceneGraph, name: string): VariableValue[] {
  const variable = variableNamed(graph, name)
  const modes = graph.variableCollections.get(variable.collectionId)?.modes ?? []
  return modes.map(({ modeId }) => variable.valuesByMode[modeId])
}

function expectNeighbours(graph: SceneGraph) {
  expect(valuesOf(graph, 'brand')).toEqual([{ r: 1, g: 0, b: 0, a: 1 }])
  expect(valuesOf(graph, 'gap')).toEqual([1, 2])
  expect(layerNamed(graph, 'Branded').boundVariables).toEqual({
    'fills/0/color': variableNamed(graph, 'brand').id
  })
}

describe.each(WAYS)('a %s save of variables with values no file can hold', (way) => {
  test.each<[string, unknown]>([
    ['a formula of another type', { expression: 'FORMULA', type: 'STRING', value: 'a' }],
    ['a formula that is none', { expression: 'FORMULA', type: 'FLOAT', value: { kind: 'odd' } }],
    ['a kept expression that is none', kept({ dataType: 5 })],
    ['a kept expression without its value', kept(null)],
    [
      'a kept expression of a function no file knows',
      kept({
        dataType: 'EXPRESSION',
        resolvedDataType: 'FLOAT',
        value: { expressionValue: { expressionFunction: 'MAKE_TEA', expressionArguments: [] } }
      })
    ],
    ['a text', 'wide'],
    ['nothing', null]
  ])('keeps the other modes of a number that holds %s', async (_what, value) => {
    await saveTwice(
      way,
      (graph) => {
        const { sizes, large } = addSizes(graph)
        const odd = graph.createVariable('odd', 'FLOAT', sizes.id, 5)
        odd.valuesByMode[large] = value as VariableValue
      },
      (graph) => {
        const [first, second] = valuesOf(graph, 'odd')
        expect(first).toBe(5)
        // A mode may go without a value; it then shows the default mode's.
        expect(second ?? 0).toBe(0)
        expectNeighbours(graph)
      }
    )
  })

  test('gives a variable without any value the default of its type', async () => {
    await saveTwice(
      way,
      (graph) => {
        const { sizes } = addSizes(graph)
        graph.createVariable('empty', 'FLOAT', sizes.id, 5).valuesByMode = {}
      },
      (graph) => {
        expect(valuesOf(graph, 'empty')[0]).toBe(0)
        expectNeighbours(graph)
      }
    )
  })

  const wrong = (value: unknown) => value as never

  test.each<[string, (made: ReturnType<typeof addSizes>, graph: SceneGraph) => void]>([
    ['a variable without its id', ({ gap }) => (gap.id = wrong(null))],
    ['a variable with odd plugin data', ({ gap }) => (gap.pluginData = wrong(true))],
    ['a collection without its id', ({ sizes }) => (sizes.id = wrong(undefined))],
    ['a collection with another id', ({ sizes }) => (sizes.id = 'nowhere')],
    ['a collection with odd plugin data', ({ sizes }) => (sizes.pluginData = wrong([null]))],
    ['a collection with an odd key', ({ sizes }) => (sizes.key = wrong(true))],
    ['a collection listing nothing', ({ sizes }) => (sizes.variableIds = [])],
    ['a collection whose list is none', ({ sizes }) => (sizes.variableIds = wrong(null))],
    ['a mode that is none', ({ sizes }) => sizes.modes.push(wrong(null))],
    ['a variable that is none', (_made, graph) => graph.variables.set('7:7', wrong(null))],
    [
      'a collection that is none',
      (_made, graph) => graph.variableCollections.set('7:7', wrong(undefined))
    ]
  ])('keeps every variable beside %s', async (_what, spoil) => {
    await saveTwice(way, (graph) => spoil(addSizes(graph), graph), expectNeighbours)
  })

  test('gives a variable whose values are none the default of its type', async () => {
    await saveTwice(
      way,
      (graph) => {
        const { sizes } = addSizes(graph)
        graph.createVariable('empty', 'FLOAT', sizes.id, 5).valuesByMode = wrong(null)
      },
      (graph) => {
        expect(valuesOf(graph, 'empty')[0]).toBe(0)
        expectNeighbours(graph)
      }
    )
  })

  test('gives a collection without a mode one', async () => {
    await saveTwice(
      way,
      (graph) => {
        addSizes(graph)
        const bare = graph.createCollection('Bare')
        graph.createVariable('lone', 'STRING', bare.id, 'a')
        bare.modes = []
      },
      (graph) => {
        const lone = variableNamed(graph, 'lone')
        const bare = graph.variableCollections.get(lone.collectionId)
        expect(bare?.name).toBe('Bare')
        expect(bare?.modes).toHaveLength(1)
        expectNeighbours(graph)
      }
    )
  })

  test('writes a variable its collection lists twice once', async () => {
    await saveTwice(
      way,
      (graph) => {
        const { sizes, gap } = addSizes(graph)
        sizes.variableIds = [gap.id, gap.id]
      },
      expectNeighbours
    )
  })

  test('writes null characters in names and texts as the sign for an unknown one', async () => {
    await saveTwice(
      way,
      (graph) => {
        const { sizes } = addSizes(graph)
        graph.createVariable('la\0bel', 'STRING', sizes.id, 'one\0two')
      },
      (graph) => {
        expect(valuesOf(graph, 'la\uFFFDbel')[0]).toBe('one\uFFFDtwo')
        expectNeighbours(graph)
      }
    )
  })
})
