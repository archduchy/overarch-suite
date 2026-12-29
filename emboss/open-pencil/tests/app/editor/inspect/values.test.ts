import { expect, test } from 'bun:test'

import { SceneGraph, type Fill } from '@open-pencil/scene-graph'

import {
  effectSummary,
  inspectedLayout,
  inspectedPaints,
  inspectedTokens,
  inspectedTypography
} from '@/app/editor/inspect/values'

function red(changes: Partial<Fill> = {}): Fill {
  const color = { r: 1, g: 0, b: 0, a: 1 }
  return { type: 'SOLID', color, opacity: 1, visible: true, ...changes }
}

function setup() {
  const graph = new SceneGraph()
  const pageId = graph.getPages()[0].id
  return { graph, pageId }
}

test('a layer’s layout lists only what it has', () => {
  const { graph, pageId } = setup()
  const plain = graph.createNode('RECTANGLE', pageId, { width: 80, height: 40 })
  const names = (id: string) => {
    const node = graph.getNode(id)
    return node ? inspectedLayout(graph, node).map(({ property }) => property) : []
  }
  expect(names(plain.id)).toEqual(['width', 'height', 'opacity'])
  const stack = graph.createNode('FRAME', pageId, { layoutMode: 'VERTICAL', itemSpacing: 8 })
  expect(names(stack.id)).toContain('itemSpacing')
  expect(inspectedTypography(graph, plain)).toEqual([])
})

test('colors are written as CSS and named by their variable, hidden paints left out', () => {
  const { graph, pageId } = setup()
  const collection = graph.createCollection('Colors')
  const variable = graph.createVariable('brand', 'COLOR', collection.id)
  const node = graph.createNode('RECTANGLE', pageId, {
    fills: [red(), red({ opacity: 0.5 }), red({ visible: false })],
    boundVariables: { 'fills/0/color': variable.id }
  })
  expect(inspectedPaints(graph, node).map(({ css, variable: name }) => [css, name])).toEqual([
    [expect.stringContaining('0.5'), null],
    ['#FF0000', 'brand']
  ])
  expect(inspectedTokens(graph, node)).toEqual([
    { id: variable.id, kind: 'variable', name: 'brand' }
  ])
})

test('a shadow reads as CSS writes it', () => {
  expect(
    effectSummary({
      type: 'DROP_SHADOW',
      color: { r: 0, g: 0, b: 0, a: 0.25 },
      offset: { x: 0, y: 4 },
      radius: 8,
      spread: 0,
      visible: true
    })
  ).toMatch(/^0px 4px 8px 0px rgba\(0, ?0, ?0, ?0\.25\)$/)
})
