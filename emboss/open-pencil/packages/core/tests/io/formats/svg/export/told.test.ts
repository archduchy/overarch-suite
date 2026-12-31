import { describe, expect, test } from 'bun:test'

import type { Fill, SceneNode, Stroke } from '@open-pencil/scene-graph'
import { createMeshPaint, uniformMesh, withMeshPaints } from '@open-pencil/scene-graph/mesh'

import type { ExportWarning } from '#core/io/types'

import { BLACK_STROKE, solid, svgOf } from './helpers'

function exported(type: SceneNode['type'], props: Partial<SceneNode>, picture?: string) {
  const warnings: ExportWarning[] = []
  const svg = svgOf(
    (graph, pageId) => {
      if (picture) graph.images.set(picture, new Uint8Array([0x89, 0x50, 0x4e, 0x47]))
      return [graph.createNode(type, pageId, { name: 'Card', width: 40, height: 40, ...props }).id]
    },
    { onWarning: (warning) => warnings.push(warning) }
  )
  return {
    svg: svg.replace(/>\s+</g, '><'),
    messages: warnings.map(({ message }) => message.replace(/\(\S+\)/, '(id)'))
  }
}

describe('an SVG export says what it changed', () => {
  const { paint: fill, mesh } = createMeshPaint(uniformMesh(2, 2, () => solid(1, 0, 0, 1, 1).color))
  const image = mesh.image
  const pluginData = withMeshPaints({ pluginData: [] }, [fill], [mesh])

  test('a mesh gradient is a picture, or nothing before its picture is drawn', () => {
    expect(exported('RECTANGLE', { fills: [fill], pluginData }, image).messages).toEqual([
      'SVG has no mesh gradient for "Card" (id): it is a picture of fixed size in the SVG, not lines or gradients.'
    ])
    // Over a plain fill, so that the layer is still in the file.
    const over = withMeshPaints({ pluginData: [] }, [solid(1, 0, 0, 1, 1), fill], [mesh])
    const fills = [solid(1, 0, 0, 1, 1), fill]
    expect(exported('RECTANGLE', { fills, pluginData: over }).messages[0]).toContain(
      'it was left out'
    )
  })

  test('an angular gradient, a noise fill, and nothing for what SVG draws', () => {
    const stops = [{ position: 0, color: solid(1, 0, 0, 1, 1).color }]
    const angular: Fill = {
      ...solid(1, 0, 0, 1, 1),
      type: 'GRADIENT_ANGULAR',
      gradientStops: stops,
      gradientTransform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }
    }
    const noise: Fill = { ...solid(1, 0, 0, 1, 1), type: 'NOISE' }
    expect(exported('RECTANGLE', { fills: [angular, noise, noise] }).messages).toEqual([
      'SVG has no angular gradient for "Card" (id): it was drawn as a radial gradient, which looks different.',
      'SVG has no noise fill for "Card" (id): it was left out.'
    ])
    expect(exported('RECTANGLE', { fills: [solid(1, 0, 0, 1, 1)] }).messages).toEqual([])
  })
})

describe('a stroke on text without saved stroke outlines', () => {
  const stroked = (align: Stroke['align']) =>
    exported('TEXT', {
      text: 'Hi there',
      fontSize: 20,
      fills: [solid(1, 0, 0, 1, 1)],
      strokes: [{ ...BLACK_STROKE, align }],
      styleRuns: [{ start: 3, length: 5, style: { fills: [solid(0, 0, 1, 1, 1)] } }]
    }).svg

  test('centred, strokes the letters over their fill', () => {
    expect(stroked('CENTER')).toMatch(/<g stroke="#000000" stroke-width="2"><text [^>]*fill="none"/)
  })

  test('outside, keeps twice the weight around the letters alone', () => {
    const svg = stroked('OUTSIDE')
    expect(svg).toMatch(/<mask id="mask0"[^>]*><rect [^>]*fill="#fff"\/><text [^>]*fill="#000"/)
    expect(svg).toMatch(/<g stroke="#000000" stroke-width="4" mask="url\(#mask0\)"><text/)
    // The ranges' own fills are left to the text itself.
    expect(svg.match(/#0000FF/gi)).toHaveLength(1)
  })

  test('inside, keeps it in the letters alone', () => {
    expect(stroked('INSIDE')).toMatch(/<mask id="mask0"[^>]*><text [^>]*fill="#fff"/)
  })
})
