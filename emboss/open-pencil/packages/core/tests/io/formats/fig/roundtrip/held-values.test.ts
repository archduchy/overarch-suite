import { expect, setDefaultTimeout, test } from 'bun:test'

import { exportFigFile, parseFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import { SceneGraph } from '@open-pencil/scene-graph'
import { recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import { expectDefined } from '@open-pencil/test-support/assert'

setDefaultTimeout(60_000)

async function reopened(graph: SceneGraph) {
  const saved = await exportFigFile(graph)
  const file = await parseFigFile(saved.buffer as ArrayBuffer)
  await populateAllFigPages(file)
  return file
}

const named = (graph: SceneGraph, name: string) =>
  expectDefined(
    [...graph.getAllNodes()].find((node) => node.name === name),
    name
  )

function themed() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const collection = graph.createCollection('Theme').id
  const size = graph.createVariable('Size', 'FLOAT', collection, 40)
  const word = graph.createVariable('Word', 'STRING', collection, 'Hello')
  return { graph, page, size, word }
}

test('a value given by hand over a bound variable is kept with its binding', async () => {
  const { graph, page, size, word } = themed()
  const box = graph.createNode('RECTANGLE', page, { name: 'Box', width: 40, height: 30 }).id
  const list = graph.createNode('FRAME', page, {
    name: 'List',
    layoutMode: 'HORIZONTAL',
    itemSpacing: 40
  }).id
  const title = graph.createNode('TEXT', page, { name: 'Title', text: 'Hello' }).id
  graph.bindVariable(box, 'width', size.id)
  graph.bindVariable(list, 'itemSpacing', size.id)
  graph.bindVariable(title, 'text', word.id)
  graph.updateNode(box, { width: 90 })
  graph.updateNode(list, { itemSpacing: 7 })
  graph.updateNode(title, { text: 'Mine' })

  const once = await reopened(graph)
  const twice = await reopened(once)
  for (const file of [once, twice]) {
    expect(named(file, 'Box')).toMatchObject({ width: 90, height: 30 })
    expect(named(file, 'List').itemSpacing).toBe(7)
    expect(named(file, 'Title').text).toBe('Mine')
    expect(named(file, 'Box').boundVariables.width).toBeDefined()
    expect(named(file, 'Title').boundVariables.text).toBeDefined()
  }
})

test('what an instance says in a layer still bound to other words is kept', async () => {
  const { graph, page, word } = themed()
  const main = graph.createNode('COMPONENT', page, { name: 'Main', width: 200, height: 100 }).id
  const title = graph.createNode('TEXT', main, { name: 'Title', text: 'Hello' }).id
  graph.bindVariable(title, 'text', word.id)
  const own = expectDefined(graph.createInstance(main, page), 'instance')
  const other = expectDefined(graph.createInstance(main, page), 'another instance')
  graph.updateNode(own.id, { name: 'Own' })
  graph.updateNode(other.id, { name: 'Other' })
  const copy = graph.getChildren(own.id)[0]
  graph.updateNode(copy.id, { text: 'Mine' })
  recordInstanceOverride(graph, copy.id, ['text'])
  expect(graph.getNode(copy.id)?.boundVariables.text).toBe(word.id)

  const file = await reopened(graph)
  const said = (name: string) => file.getChildren(named(file, name).id).map(({ text }) => text)
  expect(said('Own')).toEqual(['Mine'])
  expect(said('Other')).toEqual(['Hello'])
})

test('a layer that shows what its variable gives again keeps nothing else', async () => {
  const { graph, page, size } = themed()
  const box = graph.createNode('RECTANGLE', page, { name: 'Box', width: 40, height: 30 }).id
  graph.bindVariable(box, 'width', size.id)
  graph.updateNode(box, { width: 90 })
  const file = await reopened(graph)

  // The mark stays on the layer; the next file is written from what the layer shows then.
  const again = named(file, 'Box')
  file.updateNode(again.id, { width: 40 })
  expect(named(await reopened(file), 'Box').width).toBe(40)
})
