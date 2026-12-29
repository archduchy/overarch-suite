import { describe, expect, setDefaultTimeout, test } from 'bun:test'

import { layerNamed, pageNamed } from '#core-tests/helpers/fig/patch'
import { saveTwice, WAYS } from '#core-tests/helpers/fig/resave'

import { populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

setDefaultTimeout(60_000)

const BLUE = {
  type: 'SOLID' as const,
  color: { r: 0, g: 0, b: 1, a: 1 },
  opacity: 1,
  visible: true
}

/** An instance of a component that holds an instance of Card, and Star, another component. */
function nest(graph: SceneGraph) {
  populateAllFigPages(graph)
  const page = graph.getPages()[0].id
  const [card] = graph.getChildren(pageNamed(graph, 'Library').id)
  const star = graph.createNode('COMPONENT', page, { name: 'Star', width: 30, height: 30 })
  const words = { name: 'Words', text: 'Twinkle', width: 30, height: 10 }
  graph.createNode('TEXT', star.id, words)
  const outer = graph.createNode('COMPONENT', page, { name: 'Outer', width: 200, height: 200 })
  graph.createInstance(card.id, outer.id, { name: 'Nested' })
  const use = expectDefined(graph.createInstance(outer.id, page, { name: 'Use', x: 300 }), 'use')
  return { star, use, copy: graph.getChildren(use.id)[0] }
}

/** Takes a component out as an edit that arrives does, which leaves its instances as they are. */
function removeAlone(graph: SceneGraph, component: SceneNode) {
  for (const id of [component.id, ...component.childIds]) graph.nodes.delete(id)
  const page = expectDefined(graph.getNode(component.parentId ?? ''), 'page')
  page.childIds = page.childIds.filter((id) => id !== component.id)
}

describe.each(WAYS)('a %s save of a nested instance', (way) => {
  test('keeps the instance around one swapped to a component that is gone', async () => {
    await saveTwice(
      way,
      (graph) => {
        const { star, copy } = nest(graph)
        graph.swapInstanceComponent(copy.id, star.id)
        removeAlone(graph, star)
      },
      (graph) => {
        const use = layerNamed(graph, 'Use')
        expect(use.type).toBe('INSTANCE')
        expect(graph.getNode(use.componentId ?? '')?.name).toBe('Outer')
        const [copy] = graph.getChildren(use.id)
        expect(copy.type).toBe('INSTANCE')
        expect(graph.getChildren(copy.id).map(({ text }) => text)).toEqual(['Twinkle'])
        // The component comes back only where the file keeps deleted ones.
        const names = graph.getPages().flatMap((page) => graph.getChildren(page.id))
        expect(names.filter(({ name }) => name === 'Star')).toEqual([])
        const kept = [...graph.getAllNodes()].filter(({ name }) => name === 'Star')
        expect(kept.map(({ type }) => type)).toEqual(['COMPONENT'])
        expect(kept[0].deletedFrom).toHaveLength(1)
      }
    )
  })

  test('keeps what one shows when the instance around it became a frame', async () => {
    await saveTwice(
      way,
      (graph) => {
        const { use, copy } = nest(graph)
        const [body] = graph.getChildren(copy.id)
        Object.assign(use, { type: 'FRAME', componentId: null })
        body.fills = [BLUE]
        graph.updateNode(layerNamed(graph, 'Branded').id, { x: 5 })
      },
      (graph) => {
        const use = layerNamed(graph, 'Use')
        expect(use.type).toBe('FRAME')
        const [nested] = graph.getChildren(use.id)
        expect(nested.type).toBe('INSTANCE')
        expect(graph.getNode(nested.componentId ?? '')?.name).toBe('Card')
        const [body] = graph.getChildren(nested.id)
        expect(body.fills).toMatchObject([{ color: BLUE.color }])
        const [card] = graph.getChildren(pageNamed(graph, 'Library').id)
        expect(graph.getChildren(card.id)[0].fills).not.toMatchObject([{ color: BLUE.color }])
      }
    )
  })
})
