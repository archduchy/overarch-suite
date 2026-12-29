import { expect, test } from 'bun:test'

import { renderNodesToSVG } from '@open-pencil/core/io/formats/svg'
import { SceneGraph, type SceneNode, type Stroke } from '@open-pencil/scene-graph'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'
import { expectDefined } from '@open-pencil/test-support/assert'

function exported(path: string, props: Partial<SceneNode>, align: Stroke['align'] = 'CENTER') {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const { id } = graph.createNode('VECTOR', page, {
    width: 100,
    height: 100,
    fills: [],
    vectorNetwork: parseSVGPath(path, 'NONZERO'),
    strokes: [
      {
        type: 'SOLID',
        color: { r: 1, g: 0, b: 0, a: 1 },
        opacity: 0.5,
        visible: true,
        weight: 20,
        align
      }
    ],
    ...props
  })
  return expectDefined(renderNodesToSVG(graph, page, [id], { xmlDeclaration: false }))
}

const WEDGE = [
  { segmentId: 0, position: 0, ascent: 0.5, descent: 0.5 },
  { segmentId: 0, position: 1, ascent: 0, descent: 0 }
]

test('a stroke of changing width is a filled outline in SVG', () => {
  const svg = exported('M0 50 L100 50', { variableWidthPoints: WEDGE })
  expect(svg).toMatch(/<path [^>]*fill="#FF0000"[^>]*fill-opacity="0.5"/)
  expect(svg).not.toContain('stroke-width')
  expect(exported('M0 50 L100 50', {})).toContain('stroke-width="20"')
})

test('one inside a closed path is cut to it', () => {
  const svg = exported('M0 0 L100 0 L100 100 L0 100 Z', { variableWidthPoints: WEDGE }, 'INSIDE')
  expect(svg).toMatch(/<path [^>]*fill="#FF0000"[^>]*clip-path="url\(#/)
  expect(svg).not.toContain('stroke-width')
})
