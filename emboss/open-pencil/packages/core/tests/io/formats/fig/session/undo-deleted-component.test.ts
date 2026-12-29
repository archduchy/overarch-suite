import { beforeAll, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

beforeAll(initCodec)

/** Puts components on `first` and instances of them on `screens`; returns the layers to delete. */
type Fill = (graph: SceneGraph, first: string, screens: string) => string[]

function button(graph: SceneGraph, parent: string, name: string, x = 40): SceneNode {
  const component = graph.createNode('COMPONENT', parent, { name, x, width: 80, height: 30 })
  graph.createNode('TEXT', component.id, { name: `${name} label`, text: name })
  return component
}

const one: Fill = (graph, first, screens) => {
  graph.createNode('RECTANGLE', first, { name: 'Below' })
  graph.createInstance(button(graph, first, 'Button').id, screens)
  graph.createNode('RECTANGLE', first, { name: 'Above' })
  return ['Button']
}

const several: Fill = (graph, first, screens) => {
  const names = ['Button', 'Badge', 'Chip']
  for (const name of names) graph.createInstance(button(graph, first, name).id, screens)
  return names
}

const wholeSet: Fill = (graph, first, screens) => {
  const set = graph.createNode('COMPONENT_SET', first, { name: 'Toggle', width: 200, height: 60 })
  const [on] = ['State=On', 'State=Off'].map((name, index) =>
    button(graph, set.id, name, index * 100)
  )
  graph.createInstance(on.id, screens)
  return ['Toggle']
}

/** A Card in a frame, holding an instance of an Icon beside it and a component of its own. */
const nested: Fill = (graph, first, screens) => {
  const icon = button(graph, first, 'Icon')
  const holder = graph.createNode('FRAME', first, { name: 'Holder', x: 100, y: 100 })
  const card = graph.createNode('COMPONENT', holder.id, { name: 'Card', x: 5 })
  graph.createInstance(icon.id, card.id)
  const inner = button(graph, card.id, 'Inner')
  graph.createInstance(card.id, screens)
  graph.createInstance(inner.id, screens)
  return ['Holder', 'Icon']
}

/** Everything on the pages and the internal one, in order, with what a layer hangs from. */
function layers(graph: SceneGraph, root = graph.rootId): unknown[] {
  return graph.getChildren(root).flatMap((node) => [
    {
      id: node.id,
      name: node.name,
      place: [node.parentId, node.x, node.y, node.width, node.height],
      text: node.text,
      component: node.componentId,
      deletedFrom: node.deletedFrom
    },
    ...layers(graph, node.id)
  ])
}

/** The names and texts a person sees on every page. */
function outline(graph: SceneGraph): unknown {
  const walk = (node: SceneNode): unknown => [
    node.type,
    node.name,
    node.text,
    graph.getChildren(node.id).map(walk)
  ]
  return graph.getPages().map(walk)
}

/** What instance syncs scheduled by an edit wait for. */
const settled = () => Bun.sleep(5)

async function lazilyOpened(fill: Fill) {
  const source = new SceneGraph()
  const first = source.getPages()[0].id
  const deleted = fill(source, first, source.addPage('Screens').id)
  const bytes = await exportFigFile(source)
  const graph = await parseFigFile(bytes.slice().buffer, { populate: 'first-page' })
  const editor = createEditor({ graph })
  const named = (name: string) =>
    expectDefined(
      [...graph.getAllNodes()].find((node) => node.name === name),
      name
    )
  const [page, screens] = graph.getPages().map((each) => each.id)
  const remove = (names: string[]) => {
    editor.select(names.map((name) => named(name).id))
    editor.deleteSelected()
  }
  const mains = () =>
    graph.getChildren(screens).map((use) => {
      const main = expectDefined(graph.getNode(use.componentId ?? ''), 'main component')
      return [main.type, graph.pageOf(main.id)]
    })
  return { graph, editor, named, remove, page, screens, deleted, mains }
}

test.each([
  ['a component', one],
  ['several components', several],
  ['a component set', wholeSet],
  ['components in each other', nested]
])('undo brings back %s a page opened since uses', async (_, fill) => {
  const { graph, editor, remove, page, screens, deleted, mains } = await lazilyOpened(fill)
  const before = layers(graph, page)
  remove(deleted)
  await editor.loadPageNodes(screens)
  const internal = expectDefined(
    graph.getPages(true).find((each) => each.internalOnly),
    'internal page'
  ).id
  expect(new Set(mains().map(([, at]) => at))).toEqual(new Set([internal]))

  for (let round = 0; round < 2; round++) {
    editor.undoAction()
    await settled()
    expect(layers(graph, page)).toEqual(before)
    expect(mains()).toEqual(mains().map(() => ['COMPONENT', page]))
    expect(graph.getChildren(internal)).toEqual([])
    const saved = await parseFigFile((await exportFigFile(graph)).slice().buffer, {
      populate: 'all'
    })
    expect(outline(saved)).toEqual(outline(graph))

    // Deleted again, the components stay for the instances the page has got since.
    editor.redoAction()
    await settled()
    expect(graph.getChildren(page).filter(({ name }) => deleted.includes(name))).toEqual([])
    expect(new Set(mains().map(([, at]) => at))).toEqual(new Set([internal]))
    const without = await parseFigFile((await exportFigFile(graph)).slice().buffer, {
      populate: 'all'
    })
    expect(outline(without)).toEqual(outline(graph))
  }
})

test('undo gives a component back as it was edited, and its new instances with it', async () => {
  const { graph, editor, named, remove, page, screens } = await lazilyOpened(one)
  graph.createNode('RECTANGLE', named('Button').id, { name: 'Icon' })
  editor.updateNodeWithUndo(named('Button label').id, { text: 'Edited' }, 'Edit')
  await settled()
  const before = layers(graph, page)
  remove(['Button'])
  await editor.loadPageNodes(screens)
  editor.undoAction()
  await settled()
  expect(layers(graph, page)).toEqual(before)
  const [use] = graph.getChildren(screens)
  expect(graph.getChildren(use.id).map(({ name }) => name)).toEqual(['Button label', 'Icon'])
  expect(graph.getChildren(use.id)[0].text).toBe('Edited')
})

test('undo leaves a layer deleted from a component before it deleted, until its own undo', async () => {
  const { graph, editor, named, remove, screens } = await lazilyOpened(one)
  const label = named('Button label').id
  remove(['Button label'])
  await settled()
  const component = named('Button').id
  remove(['Button'])
  await editor.loadPageNodes(screens)
  editor.undoAction()
  expect(graph.getNode(component)?.childIds).toEqual([])
  editor.undoAction()
  expect(graph.getNode(component)?.childIds).toEqual([label])
})

test('undo brings back a page with its component for a page opened since', async () => {
  const { graph, editor, named, page, screens, mains } = await lazilyOpened(one)
  const before = layers(graph, page)
  const component = named('Button').id
  editor.recordEdit({ label: 'Delete page' }, () => graph.deleteNode(page))
  await editor.loadPageNodes(screens)
  expect(graph.getNode(component)?.deletedFrom).toHaveLength(1)
  editor.undoAction()
  expect(graph.getPages().map(({ id }) => id)).toEqual([page, screens])
  expect(layers(graph, page)).toEqual(before)
  expect(mains()).toEqual([['COMPONENT', page]])
})
