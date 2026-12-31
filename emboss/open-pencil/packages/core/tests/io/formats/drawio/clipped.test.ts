import { expect, test } from 'bun:test'

import { clippedScene } from '#core-tests/helpers/clipped'
import { decode } from 'js-base64'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { sceneGraphToDrawIO } from '#core/io/formats/drawio'
import { renderNodesToSVG } from '#core/io/formats/svg'

function written(graph: SceneGraph, nodeIds?: string[]) {
  const pageId = graph.getPages()[0].id
  const target = nodeIds ? { pageId, nodeIds } : { pageIds: [pageId] }
  return sceneGraphToDrawIO(graph, target).pages[0].cells
}

test('a layer and those clipped to it are one picture where the layer is', () => {
  const graph = new SceneGraph()
  const { below, clipped } = clippedScene(graph)
  const [card, run, beside, ...more] = written(graph)
  expect(more).toEqual([])
  expect(card.style.values.container).toBe('1')
  expect(beside.style.values.fillColor).toBe('#00FF00')
  expect(run.style.values.shape).toBe('image')
  expect(run.geometry).toMatchObject({ x: 40, y: 30, width: 80, height: 60 })

  const drawn = decode(run.style.values.image?.split(',').at(1) ?? '')
  expect(drawn).toContain('width="80" height="60"')
  expect(drawn).toMatch(/mask="url\(#clipMask\d+\)"/)
  const pageId = graph.getPages()[0].id
  expect(drawn).toBe(expectDefined(renderNodesToSVG(graph, pageId, [below.id, clipped.id])))
})

test('a hidden layer hides what is clipped to it', () => {
  const graph = new SceneGraph()
  clippedScene(graph, { visible: false })
  const cells = written(graph)
  expect(cells.map(({ visible }) => visible)).toEqual([true, false, true])
  expect(cells.some(({ style }) => style.values.fillColor === '#FF0000')).toBe(false)
})

test('chosen layers clip as they do in the document, and one without its layer is whole', () => {
  const graph = new SceneGraph()
  const { below, clipped } = clippedScene(graph)
  const widths = (nodes: SceneNode[]) =>
    written(
      graph,
      nodes.map(({ id }) => id)
    ).map(({ geometry }) => geometry.width)
  expect(widths([below, clipped])).toEqual([80])
  expect(widths([clipped])).toEqual([100])
})
