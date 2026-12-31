import { describe, expect, test } from 'bun:test'

import { clip } from '#core-tests/canvas/clip/scenes'

import type { Effect, SceneNode } from '@open-pencil/scene-graph'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

import { exportSVGOrThrow, renderNodesToSVGOrThrow, solid } from '../helpers'

const RED = solid(1, 0, 0, 1, 1)
const BLUE = solid(0, 0, 1, 1, 1)
const SHADOW: Effect = {
  type: 'DROP_SHADOW',
  color: { r: 0, g: 0, b: 0, a: 0.5 },
  offset: { x: 0, y: 4 },
  radius: 6,
  spread: 0,
  visible: true
}

function scene(changes: Partial<SceneNode> = {}, inFrame = true) {
  const graph = makeSceneGraph('Page 1')
  const page = firstPageId(graph)
  const parentId = inFrame
    ? graph.createNode('FRAME', page, { name: 'Frame', width: 100, height: 100, fills: [] }).id
    : page
  const base = graph.createNode('RECTANGLE', parentId, {
    name: 'Base',
    x: 10,
    y: 10,
    width: 40,
    height: 30,
    fills: [RED],
    ...changes
  })
  const cover = graph.createNode('RECTANGLE', parentId, {
    name: 'Cover',
    width: 90,
    height: 90,
    fills: [BLUE],
    blendMode: 'MULTIPLY'
  })
  clip(graph, cover)
  return { graph, page, parentId, base, cover }
}

const split = (svg: string) => {
  const defs = /<defs>[\s\S]*<\/defs>/.exec(svg)?.[0] ?? ''
  return { defs, body: svg.replace(defs, '') }
}
const count = (text: string, part: string) => text.split(part).length - 1

describe('SVG export of clipped layers', () => {
  test('lay them on the opaque base and hold both to a mask of it', () => {
    const { graph, parentId } = scene()
    const { defs, body } = split(exportSVGOrThrow(graph, [parentId]))
    expect(defs).toMatch(/<mask id="clipMask\d+" style="mask-type:alpha"/)
    expect(defs).toMatch(/<filter id="clipBase\d+"/)
    expect(count(defs, 'fill="#FF0000"')).toBe(1)
    expect(defs).not.toContain('fill="#0000FF"')
    // The base first, and the clipped layer over it with a blend mode of its own.
    expect(body).toMatch(
      /<g mask="url\(#clipMask\d+\)">\s*<g filter="url\(#clipBase\d+\)">[\s\S]*#FF0000[\s\S]*<\/g>[\s\S]*mix-blend-mode: multiply[\s\S]*#0000FF/
    )
  })

  test('the base’s opacity and blend mode count once, for all of them', () => {
    const { graph, parentId } = scene({ opacity: 0.5, blendMode: 'SCREEN' })
    const svg = exportSVGOrThrow(graph, [parentId])
    expect(count(svg, 'opacity="0.5"')).toBe(1)
    expect(svg).toMatch(/<g opacity="0.5" style="mix-blend-mode: screen">\s*<g mask=/)
  })

  test('the base’s shadow lies behind them, alone', () => {
    const { graph, parentId } = scene({ effects: [SHADOW], opacity: 0.5 })
    const { defs, body } = split(exportSVGOrThrow(graph, [parentId]))
    expect(count(defs, 'feGaussianBlur')).toBe(1)
    const filter = expectFilterOf(defs, /<g[^>]*filter="url\(#(fx\d+)\)"/.exec(body)?.[1])
    // The layer itself is what a shadow's filter normally ends with.
    expect(filter).not.toContain('SourceGraphic')
    expect(body.indexOf('fx')).toBeLessThan(body.indexOf('clipMask'))
  })

  test('nothing of them with a hidden base', () => {
    const { graph, parentId } = scene({ visible: false })
    graph.createNode('RECTANGLE', parentId, { width: 5, height: 5, fills: [BLUE] })
    const svg = exportSVGOrThrow(graph, [parentId])
    expect(count(svg, '#0000FF')).toBe(1)
    expect(svg).not.toContain('mask')
  })

  test('chosen on the page: with the base clipped and as large as it, alone whole', () => {
    const { graph, base, cover } = scene({}, false)
    const both = exportSVGOrThrow(graph, [base.id, cover.id])
    expect(both).toContain('width="40" height="30"')
    expect(both).toContain('mask="url(#clipMask')
    const alone = exportSVGOrThrow(graph, [cover.id])
    expect(alone).toContain('width="90" height="90"')
    expect(alone).not.toContain('mask')
  })

  test('each name is one id', () => {
    const { graph, page, parentId } = scene({ effects: [SHADOW] })
    const svg = renderNodesToSVGOrThrow(graph, page, [parentId], { layerIds: true })
    const ids = Array.from(svg.matchAll(/ id="([^"]+)"/g), ([, id]) => id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain('Base')
    expect(ids).toContain('Cover')
    expect(ids).not.toContain('Base_2')
  })
})

function expectFilterOf(defs: string, id: string | undefined): string {
  const found = new RegExp(`<filter id="${id}"[\\s\\S]*?</filter>`).exec(defs)?.[0]
  if (!found) throw new Error(`no filter ${id}`)
  return found
}
