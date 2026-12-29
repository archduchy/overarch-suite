import { describe, expect, setDefaultTimeout, test } from 'bun:test'

import { layerNamed, pageNamed } from '#core-tests/helpers/fig/patch'
import { saveTwice, WAYS } from '#core-tests/helpers/fig/resave'

import { populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

setDefaultTimeout(60_000)

/** Each page with the layers right on it. */
const pagesOf = (graph: SceneGraph) =>
  graph.getPages().map((page) => graph.getChildren(page.id).map(({ name }) => name))

/** Each collection with its variables, in the order of their names. */
const tokensOf = (graph: SceneGraph) =>
  Object.fromEntries(
    [...graph.variableCollections.values()].map(({ id, name }) => [
      name,
      [...graph.variables.values()]
        .flatMap((variable) => (variable.collectionId === id ? [variable.name] : []))
        .sort()
    ])
  )

const FIRST = ['Frame', 'Dot']
const PAGES = [FIRST, ['Card'], ['Card', 'Card'], ['Branded']]

const takeId = (graph: SceneGraph, { id, source }: SceneNode, taken: string) =>
  graph.updateNode(id, { source: { ...source, format: 'fig', id: taken } })

/** The fixture's own collection, and the ID its record has in the file. */
function tokens(graph: SceneGraph) {
  const [collection] = graph.variableCollections.values()
  return collection
}

function addNumber(
  graph: SceneGraph,
  name: string,
  id: string,
  collectionId: string,
  mode: string
) {
  graph.addVariable({
    id,
    name,
    type: 'FLOAT',
    collectionId,
    valuesByMode: { [mode]: 5 },
    description: '',
    hiddenFromPublishing: false
  })
}

/** `1:7` as `1:07`, which reads as the same ID. */
const withZero = (id: string) => id.replace(':', ':0')

describe.each(WAYS)('a %s save of a document that has one ID twice', (way) => {
  test.each<[string, (graph: SceneGraph) => string]>([
    ['a layer', (graph) => layerNamed(graph, 'A').id],
    [
      'a component',
      (graph) => {
        populateAllFigPages(graph)
        return layerNamed(graph, 'Card').id
      }
    ],
    ['another page', (graph) => pageNamed(graph, 'Library').id],
    ['a collection', (graph) => tokens(graph).id],
    ['a variable', (graph) => [...graph.variables.keys()][0]],
    ['the document', () => '0:0'],
    ['nothing', () => 'no ID']
  ])('keeps every page and layer where a page names the ID of %s', async (_what, idOf) => {
    await saveTwice(
      way,
      (graph) => {
        const taken = idOf(graph)
        takeId(graph, graph.getPages()[0], taken)
        const added = graph.addPage('Added')
        takeId(graph, added, taken)
        graph.createNode('RECTANGLE', added.id, { name: 'New' })
      },
      (graph) => {
        expect(pagesOf(graph)).toEqual([...PAGES, ['New']])
        expect(graph.getChildren(layerNamed(graph, 'Frame').id)).toHaveLength(3)
        expect(tokensOf(graph)).toEqual({ Tokens: ['brand'] })
      }
    )
  })

  test('keeps both of two layers that name one ID', async () => {
    await saveTwice(
      way,
      (graph) => {
        const { id } = layerNamed(graph, 'A')
        takeId(graph, layerNamed(graph, 'B'), id)
        takeId(graph, graph.createNode('RECTANGLE', graph.getPages()[0].id, { name: 'New' }), id)
      },
      (graph) => {
        expect(pagesOf(graph)).toEqual([[...FIRST, 'New'], ...PAGES.slice(1)])
        const frame = graph.getChildren(layerNamed(graph, 'Frame').id)
        expect(frame.map(({ name }) => name)).toEqual(['A', 'B', 'C'])
      }
    )
  })

  test.each<[string, (graph: SceneGraph) => string]>([
    ['its own collection', (graph) => tokens(graph).id],
    ['a collection after it', (graph) => graph.createCollection('Later').id],
    ['its mode', (graph) => tokens(graph).defaultModeId],
    ['a layer', (graph) => layerNamed(graph, 'A').id],
    ['a layer, with a zero before it', (graph) => withZero(layerNamed(graph, 'A').id)],
    ['its collection, with a zero before it', (graph) => withZero(tokens(graph).id)],
    ['another variable, with a zero before it', (graph) => withZero([...graph.variables.keys()][0])]
  ])('keeps a variable that has the ID of %s, and what had it', async (_what, idOf) => {
    let later = false
    await saveTwice(
      way,
      (graph) => {
        const { id, defaultModeId } = tokens(graph)
        const taken = idOf(graph)
        later = graph.variableCollections.size > 1
        addNumber(graph, 'new', taken, id, defaultModeId)
        const layer = layerNamed(graph, 'Dot')
        graph.updateNode(layer.id, { boundVariables: { width: taken } })
      },
      (graph) => {
        expect(tokensOf(graph)).toEqual({ Tokens: ['brand', 'new'], ...(later && { Later: [] }) })
        expect(pagesOf(graph)).toEqual(PAGES)
        const { width } = layerNamed(graph, 'Dot').boundVariables
        expect(graph.variables.get(String(width))?.name).toBe('new')
      }
    )
  })

  test('keeps a collection that has the ID of a variable, and that variable', async () => {
    await saveTwice(
      way,
      (graph) => {
        const [id] = graph.variables.keys()
        graph.addCollection({
          id,
          name: 'More',
          modes: [{ modeId: '90:1', name: 'Mode 1' }],
          defaultModeId: '90:1',
          variableIds: []
        })
        addNumber(graph, 'new', '90:2', id, '90:1')
      },
      (graph) => {
        expect(tokensOf(graph)).toEqual({ Tokens: ['brand'], More: ['new'] })
        expect(pagesOf(graph)).toEqual(PAGES)
      }
    )
  })
})

test('new layers with the IDs of records on pages not loaded yet cost those pages nothing', async () => {
  await saveTwice(
    'patched',
    (graph) => {
      // Only the first page is read up front, so the document does not know the others' layers.
      const [first] = graph.getPages()
      const [session] = first.id.split(':')
      for (let local = 1; local <= 20; local++) {
        const id = `${session}:${local}`
        if (!graph.nodes.has(id)) graph.createNode('RECTANGLE', first.id, { name: 'New', id })
      }
      expect(graph.nodes.has(`${session}:18`)).toBe(true)
    },
    (graph) => {
      expect(pagesOf(graph).slice(1)).toEqual(PAGES.slice(1))
      expect(layerNamed(graph, 'Card').type).toBe('COMPONENT')
      expect(tokensOf(graph)).toEqual({ Tokens: ['brand'] })
    }
  )
})
