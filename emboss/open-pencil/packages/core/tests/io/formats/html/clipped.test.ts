import { expect, test } from 'bun:test'

import { clippedFields, clippedScene } from '#core-tests/helpers/clipped'

import { sceneNodesToTailwindJSXWithLayers } from '@open-pencil/dom-css/export'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { renderNodesToHTML } from '#core/io/formats/html'
import { vectorElement } from '#core/io/formats/html/vectors'

const idOf = (id: string) => `data-open-pencil-node-id="${id}"`
const count = (text: string, part: string) => text.split(part).length - 1

/** The run's own drawing: its defs, and what it draws. */
function drawing(html: string) {
  const svg = expectDefined(/<svg[\s\S]*?<\/svg>/.exec(html))[0]
  const defs = expectDefined(/<defs>[\s\S]*<\/defs>/.exec(svg))[0]
  return { svg, defs, body: svg.replace(defs, '') }
}

test('a layer and those clipped to it are one drawing where the layer is', async () => {
  const graph = new SceneGraph()
  const { frame, below, clipped, beside } = clippedScene(graph)
  const { html } = await renderNodesToHTML(graph, [frame.id])
  const { svg, defs, body } = drawing(html)

  expect(html).not.toContain(idOf(clipped.id))
  expect(count(html, '<svg')).toBe(1)
  expect(svg).toContain(idOf(below.id))
  expect(svg).toContain('left: 40px; top: 30px')
  expect(defs).toMatch(/<mask [^>]*style="mask-type:alpha"[^>]*><rect width="80" height="60"/)
  expect(body).toMatch(/<g mask="url\(#[^)]+clipMask\d+\)">/)
  expect(body).toMatch(/<g transform="translate\(40, -60\)"><rect width="100" height="180"/)
  // What isn't clipped stays a box of its own.
  expect(html).toMatch(new RegExp(`<div [^>]*${idOf(beside.id)}`))
})

test('the box turns and fades the drawing, not each layer in it', async () => {
  const graph = new SceneGraph()
  const { frame } = clippedScene(graph, { rotation: 90, opacity: 0.5 })
  const { svg, body } = drawing((await renderNodesToHTML(graph, [frame.id])).html)
  expect(svg).toContain('opacity: 0.5; transform: rotate(90deg)')
  expect(body).not.toContain('opacity="0.5"')
  // The clipped layer stands upright on the page, so it is turned back inside the box.
  expect(body).toContain('rotate(-90')
})

test('a hidden layer hides those clipped to it, and hidden clipped ones are left out', async () => {
  const graph = new SceneGraph()
  const { frame, below, clipped } = clippedScene(graph, { visible: false })
  const { html } = await renderNodesToHTML(graph, [frame.id])
  expect(html).not.toContain('<svg')
  expect(html).not.toContain(idOf(clipped.id))

  graph.updateNode(below.id, { visible: true })
  graph.updateNode(clipped.id, { visible: false })
  const shown = await renderNodesToHTML(graph, [frame.id])
  expect(shown.html).toMatch(new RegExp(`<div [^>]*${idOf(below.id)}`))
  expect(shown.html).not.toContain(idOf(clipped.id))
})

test('text clipped to a layer keeps the line breaks of the canvas', async () => {
  const graph = new SceneGraph()
  const { frame, below, clipped, beside } = clippedScene(graph)
  graph.deleteNode(clipped.id)
  const text = graph.createNode(
    'TEXT',
    frame.id,
    clippedFields({
      text: 'one two three four',
      x: 40,
      y: 30,
      width: 60,
      height: 60,
      textAutoResize: 'HEIGHT'
    })
  )
  graph.updateNode(frame.id, { childIds: [below.id, text.id, beside.id] })
  const { body } = drawing((await renderNodesToHTML(graph, [frame.id])).html)
  expect(count(body, '<tspan')).toBeGreaterThan(1)
})

test('exported on their own, both are still one drawing', async () => {
  const graph = new SceneGraph()
  const { below, clipped } = clippedScene(graph)
  const { html } = await renderNodesToHTML(graph, [below.id, clipped.id])
  expect(count(html, '<svg')).toBe(1)
  expect(html).not.toContain(idOf(clipped.id))
  // Asked for alone, a clipped layer has nothing to be clipped to.
  const alone = await renderNodesToHTML(graph, [clipped.id])
  expect(alone.html).toMatch(new RegExp(`<div [^>]*${idOf(clipped.id)}`))
})

test('Tailwind JSX holds the same one drawing', () => {
  const graph = new SceneGraph()
  const { frame, below, clipped } = clippedScene(graph)
  for (const ids of [[frame.id], [below.id, clipped.id]]) {
    const { code, layerIds } = sceneNodesToTailwindJSXWithLayers(graph, ids, { vectorElement })
    expect(count(code, '<svg')).toBe(1)
    expect(code).toContain('<mask')
    expect(layerIds).toContain(below.id)
    expect(layerIds).not.toContain(clipped.id)
  }
})
