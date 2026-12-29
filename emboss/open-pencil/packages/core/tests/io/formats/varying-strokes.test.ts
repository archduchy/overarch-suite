import { describe, expect, test } from 'bun:test'

import {
  expectDrawnAlike,
  layerNamed,
  lottieOf,
  mismatch,
  newFrame,
  solid
} from '#core-tests/helpers/lottie'

import { SceneGraph, type SceneNode, type Stroke } from '@open-pencil/scene-graph'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'
import { profileWidthPoints, widthNetwork } from '@open-pencil/scene-graph/stroke-widths'
import { expectDefined } from '@open-pencil/test-support/assert'

import { renderNodesToPPTX } from '#core/io'
import { sceneGraphToDrawIO } from '#core/io/formats/drawio'
import { renderNodesToHTML } from '#core/io/formats/html'
import { renderNodesToSVG } from '#core/io/formats/svg'

type Shape = [SceneNode['type'], Partial<SceneNode>]
const SHAPES: Shape[] = [
  ['RECTANGLE', {}],
  ['ELLIPSE', {}],
  ['STAR', { pointCount: 5 }]
]
const PATH: Shape = [
  'VECTOR',
  { fills: [], vectorNetwork: parseSVGPath('M0 0 C20 40 40 -20 60 40', 'NONZERO') }
]

/** A frame with one shape in it, whose blue stroke narrows around it unless it is `even`. */
function framed([type, props]: Shape, align: Stroke['align'] = 'CENTER', even = false) {
  const graph = new SceneGraph()
  const frame = newFrame(graph)
  const stroke: Stroke = { ...solid(0, 0, 1), weight: 12, align }
  const layer = graph.createNode(type, frame.id, {
    name: 'Layer',
    x: 30,
    y: 20,
    width: 60,
    height: 40,
    fills: [solid(1, 0, 0)],
    strokes: [stroke],
    ...props
  })
  if (!even) {
    const network = expectDefined(widthNetwork(layer), 'path')
    graph.updateNode(layer.id, { variableWidthPoints: profileWidthPoints(network, 'WEDGE') })
  }
  return { graph, page: graph.getPages()[0].id, frame, layer }
}

describe('a shape whose stroke changes width', () => {
  test.each(SHAPES)('is a filled outline around a %s in SVG', (type, props) => {
    for (const align of ['CENTER', 'INSIDE', 'OUTSIDE'] as const) {
      const { graph, page, layer } = framed([type, props], align)
      const svg = expectDefined(renderNodesToSVG(graph, page, [layer.id]))
      expect(svg).toMatch(/<path [^>]*fill="#0000FF"/)
      expect(svg).not.toContain('stroke-width')
      expect(/clip-path|mask/.test(svg)).toBe(align !== 'CENTER')
    }
  })

  test('is drawn rather than bordered in HTML', async () => {
    for (const shape of SHAPES) {
      const { graph, frame } = framed(shape)
      const { html } = await renderNodesToHTML(graph, [frame.id])
      expect(html).toContain('<svg')
      expect(html).toMatch(/<path[^>]*#0000ff/i)
    }
    const even = framed(['RECTANGLE', {}], 'CENTER', true)
    expect((await renderNodesToHTML(even.graph, [even.frame.id])).html).not.toContain('<svg')
  })

  test('is a picture in PowerPoint and draw.io, whose borders have one width', async () => {
    const pictures = async (even: boolean) => {
      const { graph, page, frame } = framed(['RECTANGLE', {}], 'CENTER', even)
      let drawn = 0
      const rasterize = async () => {
        drawn++
        return new Uint8Array([0x89, 0x50, 0x4e, 0x47])
      }
      await renderNodesToPPTX(graph, page, [frame.id], { rasterize })
      const file = JSON.stringify(sceneGraphToDrawIO(graph, { pageIds: [page] }))
      return [drawn, file.includes('data:image/svg+xml')]
    }
    expect(await pictures(false)).toEqual([1, true])
    expect(await pictures(true)).toEqual([0, false])
  })

  test.each([...SHAPES, PATH])('plays in Lottie as a %s is drawn', async (type, props) => {
    for (const align of ['CENTER', 'INSIDE'] as const) {
      const { graph, frame } = framed([type, props], align)
      const { animation } = await lottieOf(graph, frame.id)
      expect(JSON.stringify(layerNamed(animation, 'Layer'))).not.toContain('"ty":"st"')
      expectDrawnAlike(await mismatch(graph, frame.id, [0]))
    }
  })
})
