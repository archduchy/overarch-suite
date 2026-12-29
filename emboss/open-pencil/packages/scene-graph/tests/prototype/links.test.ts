import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import {
  defaultInteraction,
  linkTargets,
  nextFlowName,
  pageFlows,
  pageLinks,
  reachableScreens
} from '@open-pencil/scene-graph/prototype'
import { expectDefined } from '@open-pencil/test-support/assert'

/** Two screens, the first holding a button that goes to the second. */
function linked() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const home = graph.createNode('FRAME', page, { name: 'Home', width: 100, height: 100 })
  const detail = graph.createNode('FRAME', page, { name: 'Detail', width: 100, height: 100 })
  const button = graph.createNode('RECTANGLE', home.id, {
    name: 'Button',
    interactions: [defaultInteraction('9:1', detail.id)]
  })
  return { graph, page, home, detail, button }
}

const targets = (graph: SceneGraph, node: SceneNode | undefined) =>
  linkTargets(expectDefined(node && graph.getNode(node.id)))

describe('prototype links', () => {
  test('a copied frame goes to its own layers and to the layers left out', () => {
    const { graph, page, home, detail, button } = linked()
    const back = graph.createNode('RECTANGLE', home.id, {
      name: 'Top',
      interactions: [defaultInteraction('9:2', button.id)]
    })
    const copy = expectDefined(graph.cloneTree(home.id, page))
    const [copiedButton, copiedTop] = graph.getChildren(copy.id)
    expect(targets(graph, copiedButton)).toEqual([detail.id])
    expect(targets(graph, copiedTop)).toEqual([copiedButton.id])
    expect(targets(graph, back)).toEqual([button.id])
  })

  test('renaming a target takes the links along', () => {
    const { graph, detail, button } = linked()
    graph.renameNodes(new Map([[detail.id, '77:7']]))
    expect(targets(graph, button)).toEqual(['77:7'])
  })

  test('a link to a deleted layer is kept, and is no link of the page', () => {
    const { graph, page, detail, button } = linked()
    expect(pageLinks(graph, page).map(({ target }) => target.name)).toEqual(['Detail'])
    graph.deleteNode(detail.id)
    expect(targets(graph, button)).toEqual([detail.id])
    expect(pageLinks(graph, page)).toEqual([])
  })

  test('an instance follows its component until it is given interactions of its own', () => {
    const { graph, page, detail } = linked()
    const component = graph.createNode('COMPONENT', page, { name: 'Card' })
    graph.createNode('RECTANGLE', component.id, { name: 'Body' })
    const instance = expectDefined(graph.createInstance(component.id, page))
    graph.updateNode(component.id, { interactions: [defaultInteraction('9:3', detail.id)] })
    graph.syncInstances(component.id)
    expect(targets(graph, instance)).toEqual([detail.id])
    graph.updateNode(instance.id, { interactions: [] })
    recordInstanceOverride(graph, instance.id, ['interactions'])
    graph.syncInstances(component.id)
    expect(targets(graph, instance)).toEqual([])
  })

  test('flows are listed by position and named after the ones there', () => {
    const { graph, page, home, detail } = linked()
    graph.updateNode(home.id, { flowStart: { name: 'Flow 1', description: '', position: 'b' } })
    graph.updateNode(detail.id, { flowStart: { name: 'Late', description: '', position: 'a' } })
    expect(pageFlows(graph, page).map(({ name }) => name)).toEqual(['Detail', 'Home'])
    expect(nextFlowName(graph, page)).toBe('Flow 2')
    expect([...reachableScreens(graph, home.id)]).toEqual([home.id, detail.id])
  })
})
