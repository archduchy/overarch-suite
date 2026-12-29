import { describe, expect, test } from 'bun:test'

import { renderJSX } from '@open-pencil/core/design-jsx'
import { sceneNodeToJSX } from '@open-pencil/design-jsx'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import {
  drawnWidthProfile,
  flippedWidthPoints,
  widthNetwork,
  widthStops
} from '@open-pencil/scene-graph/stroke-widths'
import { expectDefined, getNodeOrThrow } from '@open-pencil/test-support/assert'

async function render(jsx: string) {
  const graph = new SceneGraph()
  const [{ id }] = await renderJSX(graph, jsx)
  return { graph, node: getNodeOrThrow(graph, id) }
}

const network = (node: SceneNode) => expectDefined(widthNetwork(node), 'path')
const profile = (node: SceneNode) => drawnWidthProfile(network(node), node.variableWidthPoints)
const stops = (node: SceneNode) =>
  widthStops(network(node), node.variableWidthPoints).map((path) =>
    path.map((stop) => [stop.position, stop.ascent, stop.descent].map((n) => Number(n.toFixed(3))))
  )

const LAYERS = [
  '<Line w={100} stroke="#000" strokeWidth={8} />',
  '<Rectangle w={100} h={60} stroke="#000" strokeWidth={8} />',
  '<Ellipse w={100} h={60} stroke="#000" strokeWidth={8} />',
  '<Polygon w={100} h={60} points={6} stroke="#000" strokeWidth={8} />',
  '<Star w={100} h={60} stroke="#000" strokeWidth={8} />',
  '<Vector d="M0 0 C40 0 60 50 100 50 L160 0" stroke="#000" strokeWidth={8} />',
  '<Vector d="M0 0 L50 0 L50 50 Z M80 0 L120 40" stroke="#000" strokeWidth={8} />'
]
const withProfile = (jsx: string, value: string) => jsx.replace(' />', ` ${value} />`)

describe('strokeWidthProfile', () => {
  test.each(LAYERS)('%s takes a profile and writes it back', async (jsx) => {
    const { graph, node } = await render(withProfile(jsx, 'strokeWidthProfile="quarter_taper"'))
    expect(profile(node)).toEqual({ profile: 'QUARTER_TAPER', flipped: false })
    const written = sceneNodeToJSX(node.id, graph)
    expect(written).toContain('strokeWidthProfile="quarter_taper"')
    expect(profile((await render(written)).node).profile).toBe('QUARTER_TAPER')
  })

  test.each(LAYERS)('%s keeps other widths, on both sides', async (jsx) => {
    const own = '{[{ position: 0.2, left: 2, right: 0.25 }, { position: 0.9, width: 0.5 }]}'
    const { graph, node } = await render(withProfile(jsx, `strokeWidthProfile=${own}`))
    expect(stops(node)[0]).toEqual([
      [0.2, 2, 0.25],
      [0.9, 0.25, 0.25]
    ])
    const again = await render(sceneNodeToJSX(node.id, graph))
    expect(stops(again.node)).toEqual(stops(node))
  })

  test('a turned profile and paths with widths of their own come back as they were', async () => {
    const { graph, node } = await render(withProfile(LAYERS[0], 'strokeWidthProfile="wedge"'))
    graph.updateNode(node.id, {
      variableWidthPoints: flippedWidthPoints(network(node), node.variableWidthPoints)
    })
    const turned = await render(sceneNodeToJSX(node.id, graph))
    expect(profile(turned.node)).toEqual({ profile: 'WEDGE', flipped: true })
    const two = await render(
      withProfile(LAYERS[6], 'strokeWidthProfile={[{ path: 1, position: 0.5, width: 3 }]}')
    )
    expect(stops(two.node)).toEqual([[], [[0.5, 1.5, 1.5]]])
    const again = await render(sceneNodeToJSX(two.node.id, two.graph))
    expect(stops(again.node)).toEqual(stops(two.node))
  })

  test('is left off layers that keep one width, and refuses what it does not know', async () => {
    const rounded = await render(
      '<Rectangle w={9} h={9} rounded={2} stroke="#000" strokeWidthProfile="wedge" />'
    )
    expect(rounded.node.variableWidthPoints).toEqual([])
    const plain = await render(LAYERS[1])
    expect(sceneNodeToJSX(plain.node.id, plain.graph)).not.toContain('strokeWidthProfile')
    for (const value of ['"bulge"', '{[{ position: 2, width: 1 }]}', '{[{ position: 0 }]}']) {
      await expect(render(withProfile(LAYERS[1], `strokeWidthProfile=${value}`))).rejects.toThrow(
        'strokeWidthProfile'
      )
    }
  })
})
