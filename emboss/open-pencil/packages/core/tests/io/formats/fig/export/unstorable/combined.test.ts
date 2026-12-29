import { describe, expect, setDefaultTimeout, test } from 'bun:test'

import { open } from '#core-tests/helpers/fig/archive'
import { layerNamed, pageNamed } from '#core-tests/helpers/fig/patch'
import { saveTwice, WAYS } from '#core-tests/helpers/fig/resave'

import { exportFigFile, parseFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { readFixtureArrayBuffer } from '@open-pencil/test-support/paths'

setDefaultTimeout(60_000)

/** Values no layer has, as an edit of someone else's may leave them. */
const wrong = (value: unknown) => value as never

/** Takes a component out as an edit that arrives does, which leaves its instances as they are. */
function removeAlone(graph: SceneGraph, component: SceneNode) {
  for (const id of [component.id, ...component.childIds]) graph.nodes.delete(id)
  const parent = graph.getNode(component.parentId ?? '')
  if (parent) parent.childIds = parent.childIds.filter((id) => id !== component.id)
}

const addText = (graph: SceneGraph) =>
  graph.createNode('TEXT', graph.getPages()[0].id, { name: 'Words', text: 'Hello you' })

const FAULTS: [string, (graph: SceneGraph) => void][] = [
  [
    'a run without a style',
    (graph) => (addText(graph).styleRuns = wrong([{ start: 0, length: 1 }]))
  ],
  ['runs that are none', (graph) => (addText(graph).styleRuns = wrong([null, 5]))],
  [
    'an action that is none',
    (graph) =>
      (addText(graph).interactions = wrong([
        { id: '1:1', trigger: { type: 'ON_CLICK' }, actions: [null] }
      ]))
  ],
  [
    'interactions that are none',
    (graph) => (addText(graph).interactions = wrong([null, { id: '1:1' }]))
  ],
  ['fills that are none', (graph) => (addText(graph).fills = wrong(null))],
  [
    'a list of libraries that is none',
    (graph) => {
      addText(graph)
      graph.enabledLibraries = wrong(null)
    }
  ]
]

describe.each(WAYS)('a %s save of a document with more than one fault', (way) => {
  test.each(FAULTS)('keeps the layers of %s and of a component that is gone', async (_, fault) => {
    await saveTwice(
      way,
      (graph) => {
        populateAllFigPages(graph)
        fault(graph)
        removeAlone(graph, layerNamed(graph, 'Card'))
      },
      (graph) => {
        expect(layerNamed(graph, 'Words')).toMatchObject({ type: 'TEXT', text: 'Hello you' })
        expect(layerNamed(graph, 'B')).toMatchObject({ x: 30, width: 20 })
        const used = graph.getChildren(pageNamed(graph, 'Used').id)
        expect(used).toHaveLength(2)
        for (const { id } of used)
          expect(graph.getChildren(id).map(({ name }) => name)).toEqual(['Body'])
      }
    )
  })
})

test('many instances that each hold one of a component that is gone save in time', async () => {
  const graph = new SceneGraph()
  const [page] = graph.getPages()
  const library = graph.addPage('Library').id
  const card = graph.createNode('COMPONENT', library, { name: 'Card', width: 50, height: 50 })
  for (const name of ['One', 'Two', 'Three']) graph.createNode('RECTANGLE', card.id, { name })
  const outer = graph.createNode('COMPONENT', library, { name: 'Outer', width: 90, height: 90 })
  graph.createInstance(card.id, outer.id, { name: 'Nested' })
  for (let x = 0; x < 900; x++) graph.createInstance(outer.id, page.id, { name: `Use ${x}`, x })
  // One copy is unlike the rest, so the component cannot come back from them.
  const copies = [...graph.nodes.values()].filter(({ name }) => name === 'One')
  graph.updateNode(copies[copies.length - 1].id, { opacity: 0.3 })
  removeAlone(graph, card)
  const saved = await open(await exportFigFile(graph))
  populateAllFigPages(saved)
  const uses = saved.getChildren(saved.getPages()[0].id)
  expect(uses).toHaveLength(900)
  const nested = uses.map(({ id }) => saved.getChildren(id)[0])
  expect(nested.every(({ id }) => saved.getChildren(id).length === 3)).toBe(true)
}, 20_000)

test('a repaired save leaves the defaults the reader gave component properties', async () => {
  const graph = await parseFigFile(readFixtureArrayBuffer('slots.fig'))
  populateAllFigPages(graph)
  const panel = layerNamed(graph, 'Panel')
  const saved = () => structuredClone(panel.source.fig.rawNodeFields.componentPropDefs)
  const before = saved()
  expect(JSON.stringify(before)).toContain('initialValue')
  // A value no file can hold, beside them.
  panel.source.fig.rawNodeFields = { ...panel.source.fig.rawNodeFields, version: 5 }
  addText(graph).fills = wrong(null)
  await exportFigFile(graph)
  expect(panel.source.fig.rawNodeFields.version).toBeUndefined()
  expect(saved()).toEqual(before)
})
