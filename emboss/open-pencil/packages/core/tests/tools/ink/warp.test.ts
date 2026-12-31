import { describe, expect, test } from 'bun:test'

import { parseColor } from '@open-pencil/scene-graph/color'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'

import { inkStroke, solidFill } from '#core/ink/layers'

import { setupInk } from './helpers'

const red = [solidFill(parseColor('#FF0000'))]

function setupBanner() {
  const ink = setupInk()
  const { graph, pageId, layer } = ink
  const group = graph.createNode('GROUP', pageId, { x: 100, y: 100, width: 200, height: 40 })
  const plate = graph.createNode('RECTANGLE', group.id, { width: 200, height: 40, fills: red })
  const dot = graph.createNode('ELLIPSE', group.id, { x: 95, y: 15, width: 10, height: 10 })
  const boundsOf = (id: string) => getAxisAlignedWorldBounds(layer(id), graph)
  return { ...ink, group, plate, dot, boundsOf }
}

describe('warp_layers', () => {
  test('bends a group round a circle with its middle in place', async () => {
    const { graph, call, group, boundsOf } = setupBanner()
    const { results } = await call('warp_layers', {
      ids: [group.id],
      warp: { kind: 'BEND', degrees: 180 }
    })
    expect(results.map(({ id }) => id)).toEqual(graph.getChildren(group.id).map(({ id }) => id))
    // Half a ring whose middle line is 200 long, so its outer edge is 200 / pi + 20 from its centre.
    const radius = 200 / Math.PI + 20
    const plate = boundsOf(results[0].id)
    expect(plate.width).toBeCloseTo(2 * radius, 0)
    expect(plate.height).toBeCloseTo(radius, 0)
    expect(plate.y).toBeCloseTo(100, 0)
    const dot = boundsOf(results[1].id)
    expect(dot.x + dot.width / 2).toBeCloseTo(200, 1)
    expect(dot.y + dot.height / 2).toBeCloseTo(120, 0)
    const box = boundsOf(group.id)
    expect(box.width).toBeCloseTo(plate.width, 1)
  })

  test('refuses a bend that would fold over', async () => {
    const { call, group } = setupBanner()
    const tight = { kind: 'BEND', degrees: 200, axis: 'VERTICAL' }
    await expect(call('warp_layers', { ids: [group.id], warp: tight })).rejects.toThrow(
      'beyond 22 degrees'
    )
  })

  test('draws the box of the layers into four edges', async () => {
    const { call, group, colorsAt, boundsOf } = setupBanner()
    const warp = {
      kind: 'ENVELOPE',
      top: [
        { x: 0, y: 0 },
        { x: 100, y: 50 },
        { x: 200, y: 0 }
      ],
      bottom: [
        { x: 0, y: 200 },
        { x: 200, y: 200 }
      ]
    }
    const { results } = await call('warp_layers', { ids: [group.id], warp })
    const plate = boundsOf(results[0].id)
    expect([plate.x, plate.y, plate.width, plate.height].map(Math.round)).toEqual([0, 0, 200, 200])
    const [corner, dip, inside] = await colorsAt(
      [group.id],
      [
        [3, 20],
        [100, 40],
        [100, 60]
      ]
    )
    expect([corner, dip, inside]).toEqual(['#FF0000', 'none', '#FF0000'])
  })

  test('pinches in, blows up, and leaves what is out of reach', async () => {
    const { graph, pageId, call, boundsOf } = setupBanner()
    const small = graph.createNode('ELLIPSE', pageId, { x: 90, y: 90, width: 20, height: 20 })
    const far = graph.createNode('RECTANGLE', pageId, { x: 300, y: 0, width: 20, height: 20 })
    const at = { x: 100, y: 100 }
    const ids = [small.id, far.id]
    const { results } = await call('warp_layers', {
      ids,
      warp: { kind: 'PINCH', amount: -1, at, radius: 100 }
    })
    expect(boundsOf(results[0].id).width).toBeCloseTo(39.6, 0)
    expect(boundsOf(results[1].id)).toEqual({ x: 300, y: 0, width: 20, height: 20 })
  })

  test('keeps a vector the layer it is, and the widths along its line', async () => {
    const { graph, call, made, layer } = setupInk()
    const line = await made('draw_ink', {
      weight: 8,
      lines: [
        {
          points: [
            { x: 0, y: 0, width: 1 },
            { x: 100, y: 0, width: 3 },
            { x: 200, y: 0, width: 1 }
          ]
        }
      ]
    })
    const { results } = await call('warp_layers', {
      ids: [line.id],
      warp: { kind: 'WAVE', height: 20, count: 2 }
    })
    expect(results[0].id).toBe(line.id)
    const { vectorNetwork, variableWidthPoints } = layer(line.id)
    const segments = vectorNetwork?.segments ?? []
    expect(segments.length).toBeGreaterThan(8)
    expect(segments.length).toBeLessThan(40)
    const widest = variableWidthPoints.toSorted((a, b) => b.ascent - a.ascent)[0]
    const start = vectorNetwork?.vertices[segments[widest.segmentId].start]
    expect((start?.x ?? 0) + widest.position * (200 / segments.length)).toBeCloseTo(100, 0)
    expect(graph.getNode(line.id)?.strokes).toHaveLength(1)
  })

  test('outlines text, and names what it cannot bend', async () => {
    const { graph, pageId, call } = setupInk()
    const text = graph.createNode('TEXT', pageId, { width: 90, height: 30, text: 'Label' })
    const frame = graph.createNode('FRAME', pageId, { name: 'Card', width: 50, height: 50 })
    graph.createNode('RECTANGLE', frame.id, {
      width: 5,
      height: 5,
      strokes: [inkStroke(red[0].color, 1)]
    })
    const warp = { kind: 'BEND', degrees: 40 }
    const { results, not_bent } = await call('warp_layers', { ids: [text.id, frame.id], warp })
    expect(results.map(({ name }) => name)).toEqual([text.name])
    expect(not_bent).toEqual(['Card'])
    await expect(call('warp_layers', { ids: [frame.id], warp })).rejects.toThrow('outline to bend')
  })
})
