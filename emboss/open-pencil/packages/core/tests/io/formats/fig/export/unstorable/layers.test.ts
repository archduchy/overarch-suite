import { describe, expect, setDefaultTimeout, test } from 'bun:test'

import { layerNamed } from '#core-tests/helpers/fig/patch'
import { saveTwice, WAYS } from '#core-tests/helpers/fig/resave'

import { populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import type { SceneGraph, SourceMetadata } from '@open-pencil/scene-graph'

setDefaultTimeout(60_000)

/** Values of the wrong shape, as an edit of someone else's may leave them. */
const wrong = (value: unknown) => value as never

/** What the file kept of a layer, with `parts` of it as they never come from a file. */
const keptWith = (source: SourceMetadata, parts: Record<string, unknown>): SourceMetadata => ({
  ...source,
  fig: { ...source.fig, ...parts } as SourceMetadata['fig']
})

/** A saved field a file does hold. */
const GOOD = { userFacingVersion: '3' }

/** The fixture's other layers are there and as they were. */
function expectNeighbours(graph: SceneGraph) {
  expect(layerNamed(graph, 'B')).toMatchObject({ x: 30, width: 20, height: 20 })
  expect(layerNamed(graph, 'Dot')).toMatchObject({ x: 300, width: 10 })
  expect(layerNamed(graph, 'Branded').boundVariables).toEqual({
    'fills/0/color': [...graph.variables.keys()][0]
  })
}

describe.each(WAYS)('a %s save of layers with values no file can hold', (way) => {
  test.each([
    ['a name the schema does not have', { maskType: 'SIDEWAYS' }],
    ['a value of another type', { isStateGroup: 'yes', version: 5 }],
    ['a list with nothing in it', { exportSettings: [null] }],
    ['a map of variables with nothing in it', { variableConsumptionMap: { entries: [null] } }]
  ])('leaves out %s and keeps the values beside it', async (_what, bad) => {
    await saveTwice(
      way,
      (graph) => {
        const layer = layerNamed(graph, 'A')
        const rawNodeFields = { ...bad, ...GOOD }
        // Two updates, as the first notes in `source` which fields it changed.
        graph.updateNode(layer.id, { x: 7 })
        graph.updateNode(layer.id, { source: keptWith(layer.source, { rawNodeFields }) })
      },
      (graph) => {
        const layer = layerNamed(graph, 'A')
        expect(layer.x).toBe(7)
        const { rawNodeFields } = layer.source.fig
        expect(rawNodeFields).toMatchObject(GOOD)
        for (const [field, value] of Object.entries(bad))
          expect(rawNodeFields[field]).not.toEqual(value)
        expectNeighbours(graph)
      }
    )
  })

  test('writes a null character as the sign for an unknown one', async () => {
    await saveTwice(
      way,
      (graph) => {
        graph.updateNode(layerNamed(graph, 'A').id, { name: 'A\0A' })
        const page = graph.getPages()[0].id
        graph.createNode('TEXT', page, { name: 'Words', text: 'one\0two', width: 80, height: 20 })
      },
      (graph) => {
        expect(layerNamed(graph, 'A\uFFFDA')).toMatchObject({ x: 0, width: 20 })
        expect(layerNamed(graph, 'Words').text).toBe('one\uFFFDtwo')
        expectNeighbours(graph)
      }
    )
  })

  test('keeps an instance whose overrides are none', async () => {
    await saveTwice(
      way,
      (graph) => {
        populateAllFigPages(graph)
        const page = graph.addPage('More')
        const card = layerNamed(graph, 'Card')
        const instance = graph.createInstance(card.id, page.id, { name: 'Odd' })
        if (!instance) throw new Error('Expected an instance')
        const source = keptWith(instance.source, {
          symbolOverrides: [null, { guidPath: 5 }],
          componentPropAssignments: 'none',
          derivedSymbolData: [5],
          rawSize: { x: 'wide' },
          uniformScaleFactor: 'twice'
        })
        graph.updateNode(instance.id, { source })
      },
      (graph) => {
        const instance = layerNamed(graph, 'Odd')
        expect(instance.type).toBe('INSTANCE')
        expect(instance.width).toBe(100)
        expect(graph.getChildren(instance.id).map(({ name }) => name)).toEqual(['Body'])
        expectNeighbours(graph)
      }
    )
  })

  test('keeps a layer whose record lost its parts', async () => {
    await saveTwice(
      way,
      (graph) =>
        graph.updateNode(layerNamed(graph, 'A').id, { x: 7, source: wrong({ fig: null }) }),
      (graph) => {
        expect(layerNamed(graph, 'A')).toMatchObject({ x: 7, width: 20 })
        expectNeighbours(graph)
      }
    )
  })

  test('keeps a layer whose picture has a name that is no hash', async () => {
    await saveTwice(
      way,
      (graph) =>
        graph.updateNode(layerNamed(graph, 'A').id, {
          fills: [
            {
              type: 'IMAGE',
              imageHash: 'not a hash',
              imageScaleMode: 'FILL',
              color: { r: 0, g: 0, b: 0, a: 1 },
              opacity: 0.5,
              visible: true
            }
          ]
        }),
      (graph) => {
        const [fill, ...others] = layerNamed(graph, 'A').fills
        expect(others).toEqual([])
        expect(fill).toMatchObject({ type: 'IMAGE', opacity: 0.5 })
        expectNeighbours(graph)
      }
    )
  })
})
