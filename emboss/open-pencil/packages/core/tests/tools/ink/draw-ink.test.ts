import { describe, expect, test } from 'bun:test'

import { refused, getTool } from '#core-tests/helpers/tools'

import { widthNetwork, widthOnSegment } from '@open-pencil/scene-graph/stroke-widths'
import { expectDefined } from '@open-pencil/test-support/assert'

import { setupInk } from './helpers'

const LINE = [
  { x: 40, y: 80 },
  { x: 90, y: 20 },
  { x: 160, y: 60 }
]
const BOX = [
  { x: 10, y: 10, corner: true },
  { x: 90, y: 10, corner: true },
  { x: 90, y: 70, corner: true },
  { x: 10, y: 70, corner: true }
]

describe('draw_ink', () => {
  test('draws a vector through its points, placed where they are', async () => {
    const { made } = setupInk()
    const node = await made('draw_ink', { lines: [{ points: LINE }], weight: 6, color: '#ff0000' })
    expect(node.type).toBe('VECTOR')
    const through = node.vectorNetwork?.vertices.map(({ x, y }) => [x + node.x, y + node.y])
    expect(through?.map((at) => at.map(Math.round))).toEqual(LINE.map(({ x, y }) => [x, y]))
    expect(node.strokes[0]).toMatchObject({ weight: 6, color: { r: 1, g: 0, b: 0 } })
  })

  test('takes a width at any point and keeps the same line for the same call', async () => {
    const { made } = setupInk()
    const points = LINE.map((point, index) => ({ ...point, width: [0, 2, 0.5][index] }))
    const args = { lines: [{ points }], wobble: { amount: 3 }, seed: 9 }
    const [one, two] = [await made('draw_ink', args), await made('draw_ink', args)]
    expect(one.vectorNetwork).toEqual(two.vectorNetwork)
    expect(one.variableWidthPoints).toEqual(two.variableWidthPoints)
    const total = (at: { ascent: number; descent: number }) => at.ascent + at.descent
    const [widest] = one.variableWidthPoints.toSorted((a, b) => total(b) - total(a))
    expect(total(widest)).toBeCloseTo(2, 1)
  })

  test('a saved profile is there for the next line, and an unknown one says which there are', async () => {
    const { figma, made } = setupInk()
    const lines = [{ points: LINE }]
    const widths = [
      { position: 0, width: 0 },
      { position: 0.4, left: 0.9, right: 0.1 },
      { position: 1, width: 0.2 }
    ]
    const first = await made('draw_ink', { lines, widths, save_profile: 'reed' })
    const second = await made('draw_ink', { lines, widths: 'reed' })
    expect(second.variableWidthPoints).toEqual(first.variableWidthPoints)
    const answer = await refused(() => getTool('draw_ink').execute(figma, { lines, widths: 'oak' }))
    expect(answer.error).toContain('"reed"')
  })

  test('inks a shape on its own stroke and a rounded one with a line over it', async () => {
    const { graph, pageId, call, layer } = setupInk()
    const box = { x: 20, y: 30, width: 100, height: 60 }
    const plain = graph.createNode('RECTANGLE', pageId, box)
    const round = graph.createNode('RECTANGLE', pageId, { ...box, cornerRadius: 12, rotation: 30 })
    const { results } = await call('draw_ink', { ids: [plain.id, round.id], light: {} })
    expect(results.map(({ added }) => added)).toEqual([false, true])
    expect(layer(plain.id).variableWidthPoints.length).toBeGreaterThan(3)
    const line = layer(results[1].id)
    expect(line).toMatchObject({ type: 'VECTOR', rotation: 30, name: 'Rectangle ink' })
    expect([line.x, line.y, line.width, line.height].map(Math.round)).toEqual([20, 30, 100, 60])
  })

  test('the light keeps its side on a turned layer', async () => {
    const { graph, pageId, call, layer } = setupInk()
    const size = { width: 80, height: 80, x: 0, y: 0 }
    const upright = graph.createNode('RECTANGLE', pageId, size)
    const turned = graph.createNode('RECTANGLE', pageId, { ...size, rotation: 180 })
    await call('draw_ink', { ids: [upright.id, turned.id], light: { from: 0, strength: 1 } })
    const top = (id: string) => {
      const node = layer(id)
      const outline = expectDefined(widthNetwork(node), 'outline')
      return widthOnSegment(outline, node.variableWidthPoints, 0, 0.5)
    }
    expect(top(upright.id)?.ascent).toBeLessThan(0.2)
    expect(top(turned.id)?.ascent).toBeGreaterThan(0.8)
  })

  test('a wobbling hand turns a shape into a path whose fill strays with it', async () => {
    const { graph, pageId, made } = setupInk()
    const box = graph.createNode('RECTANGLE', pageId, { width: 80, height: 50 })
    const node = await made('draw_ink', { ids: [box.id], wobble: { amount: 3 } })
    expect(node).toMatchObject({ type: 'VECTOR', name: 'Rectangle' })
    expect(node.fills).toEqual(box.fills)
    expect(node.vectorNetwork?.regions).toHaveLength(1)
    expect(graph.getNode(box.id)).toBeUndefined()
  })

  test('corners gather ink where the picture shows it', async () => {
    const { made, picture } = setupInk()
    const args = { lines: [{ points: BOX, closed: true }], weight: 4 }
    const plain = await made('draw_ink', args)
    const heavy = await made('draw_ink', { ...args, corners: 3 })
    expect(await picture([heavy.id])).not.toEqual(await picture([plain.id]))
  })

  test('refuses lines and ids together and a place that is no parent', async () => {
    const { figma, graph, pageId } = setupInk()
    const box = graph.createNode('RECTANGLE', pageId, {})
    const run = (args: Record<string, unknown>) => () => getTool('draw_ink').execute(figma, args)
    const lines = [{ points: LINE }]
    expect((await refused(run({}))).error).toContain('either lines or ids')
    expect((await refused(run({ lines, ids: [box.id] }))).error).toContain('either lines or ids')
    expect((await refused(run({ lines, parent_id: box.id }))).error).toContain('cannot hold layers')
  })
})
