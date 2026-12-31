import { describe, expect, test } from 'bun:test'

import { clip } from '#core-tests/canvas/clip/scenes'

import { createEditor } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import { isClippedToBelow } from '@open-pencil/scene-graph/pictures'

/** Base, two layers clipped to it, and one above that is not. */
function scene() {
  const editor = createEditor()
  const { graph } = editor
  const page = editor.state.currentPageId
  const add = (name: string) => graph.createNode('RECTANGLE', page, { name, width: 40, height: 40 })
  const base = add('base')
  const low = add('low')
  const high = add('high')
  const other = add('other')
  clip(graph, low)
  clip(graph, high)
  /** The layers of a container from bottom to top, the clipped ones with a "+". */
  const layers = (id = page) =>
    graph.getChildren(id).map((node) => `${isClippedToBelow(node) ? '+' : ''}${node.name}`)
  return { editor, graph, base, low, high, other, layers, figma: new FigmaAPI(graph) }
}

describe('clipped layers in a new container', () => {
  test('a group of them is clipped in their place, and undo puts them back', () => {
    const { editor, low, high, layers } = scene()
    editor.select([low.id, high.id])
    const [group] = editor.groupSelected()
    expect(layers()).toEqual(['base', '+Group 1', 'other'])
    expect(layers(group)).toEqual(['low', 'high'])
    editor.undoAction()
    expect(layers()).toEqual(['base', '+low', '+high', 'other'])
  })

  test('a component around one of them keeps it on its base', () => {
    const { figma, low, layers } = scene()
    const proxy = figma.getNodeById(low.id)
    if (!proxy) throw new Error('no layer')
    const component = figma.createComponentFromNode(proxy)
    expect(layers()).toEqual(['base', '+low', '+high', 'other'])
    expect(layers(component.id)).toEqual(['low'])
  })

  test('a group around the base stays under what is clipped to it', () => {
    const { figma, graph, base, low, layers } = scene()
    const proxies = [base, low].map((node) => {
      const proxy = figma.getNodeById(node.id)
      if (!proxy) throw new Error('no layer')
      return proxy
    })
    const group = figma.group(proxies, figma.currentPage)
    expect(layers()).toEqual(['Group', '+high', 'other'])
    expect(layers(group.id)).toEqual(['base', '+low'])
    expect(graph.getNode(group.id)?.type).toBe('GROUP')
  })

  test('a group of a whole run or of other layers goes on top as before', () => {
    const { figma, base, low, high, layers } = scene()
    const proxies = [base, low, high].map((node) => {
      const proxy = figma.getNodeById(node.id)
      if (!proxy) throw new Error('no layer')
      return proxy
    })
    const group = figma.group(proxies, figma.currentPage)
    expect(layers()).toEqual(['other', 'Group'])
    expect(layers(group.id)).toEqual(['base', '+low', '+high'])
  })

  test('taking a clipped group apart leaves its layers clipped', () => {
    const { editor, low, high, layers } = scene()
    editor.select([low.id, high.id])
    editor.groupSelected()
    editor.ungroupSelected()
    expect(layers()).toEqual(['base', '+low', '+high', 'other'])
  })
})

describe('flattening beside clipped layers', () => {
  test('a clipped layer stays clipped, and a base stays under its layers', () => {
    const { figma, base, low, layers } = scene()
    for (const { id } of [low, base]) {
      const proxy = figma.getNodeById(id)
      if (!proxy) throw new Error('no layer')
      figma.flatten([proxy])
    }
    expect(layers()).toEqual(['base', '+low', '+high', 'other'])
  })
})
