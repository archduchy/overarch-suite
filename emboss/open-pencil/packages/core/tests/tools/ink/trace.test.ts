import { describe, expect, test } from 'bun:test'

import type { SceneNode } from '@open-pencil/scene-graph'
import { parseColor } from '@open-pencil/scene-graph/color'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'

import { storeImage } from '#core/figma-api/images'
import { solidFill } from '#core/ink/layers'

import { setupInk } from './helpers'

const fillOf = (color: string) => ({ fills: [solidFill(parseColor(color))] })

/** A layer with a picture of a red square with a hole, a blue disc, and a black lens on white. */
async function setupPicture(placed: Partial<SceneNode> = {}) {
  const ink = setupInk()
  const { graph, pageId, picture } = ink
  const art = graph.createNode('FRAME', pageId, { width: 200, height: 100, ...fillOf('#FFFFFF') })
  graph.createNode('RECTANGLE', art.id, {
    x: 10,
    y: 20,
    width: 60,
    height: 60,
    ...fillOf('#D02020')
  })
  graph.createNode('RECTANGLE', art.id, {
    x: 30,
    y: 40,
    width: 20,
    height: 20,
    ...fillOf('#FFFFFF')
  })
  graph.createNode('ELLIPSE', art.id, { x: 90, y: 20, width: 40, height: 40, ...fillOf('#2040D0') })
  const lens = [
    { x: 145, y: 50, corner: true },
    { x: 165, y: 40 },
    { x: 185, y: 50, corner: true },
    { x: 165, y: 60 }
  ]
  const line = await ink.made('draw_ink', {
    parent_id: art.id,
    fill: '#101010',
    lines: [{ closed: true, points: lens }]
  })
  graph.updateNode(line.id, { strokes: [] })
  const imageHash = storeImage(graph, await picture([art.id]))
  graph.deleteNode(art.id)
  const shown = graph.createNode('RECTANGLE', pageId, {
    x: 300,
    y: 50,
    width: 200,
    height: 100,
    fills: [
      { ...solidFill(parseColor('#000000')), type: 'IMAGE', imageHash, imageScaleMode: 'FILL' }
    ],
    ...placed
  })
  const pointsOf = (id: string) => ink.layer(id).vectorNetwork?.vertices.length
  return { ...ink, shown, pointsOf }
}

describe('trace_picture', () => {
  test('gives a layer for each colour, exactly where it was, with few points', async () => {
    const { graph, call, layer, shown, pointsOf } = await setupPicture()
    const { results, id } = await call('trace_picture', { id: shown.id })
    expect(results.map(({ name }) => name)).toEqual(['#FFFFFF', '#D02020', '#2040D0', '#101010'])
    expect(layer(shown.id).visible).toBe(false)
    expect(graph.getNode(String(id))?.parentId).toBe(shown.parentId)
    const [, red, blue, black] = results
    const box = getAxisAlignedWorldBounds(layer(red.id), graph)
    expect([box.x, box.y, box.width, box.height].map(Math.round)).toEqual([310, 70, 60, 60])
    expect(pointsOf(red.id)).toBe(8)
    expect(pointsOf(blue.id)).toBe(4)
    expect(pointsOf(black.id)).toBe(2)
  })

  test('leaves the background out, splits shapes, and keeps the picture when asked', async () => {
    const { call, layer, shown } = await setupPicture()
    const { results } = await call('trace_picture', {
      id: shown.id,
      colors: 2,
      background: false,
      split: true,
      keep_picture: true
    })
    expect(results).toHaveLength(3)
    expect(new Set(results.map(({ name }) => name)).size).toBe(1)
    expect(layer(shown.id).visible).toBe(true)
  })

  test('traces only what the layer shows of a cropped, turned picture', async () => {
    const { graph, call, layer, shown } = await setupPicture({ width: 100, rotation: 90 })
    const { results } = await call('trace_picture', { id: shown.id, background: false })
    const [red] = results
    const own = getAxisAlignedWorldBounds(layer(shown.id), graph)
    const box = getAxisAlignedWorldBounds(layer(red.id), graph)
    // The middle half of the picture shows, so 20 of the square's 60 pixels do.
    expect([box.width, box.height].map(Math.round)).toEqual([60, 20])
    expect(box.y).toBeCloseTo(own.y, 0)
  })

  test('says why a layer has nothing to trace', async () => {
    const { graph, pageId, call } = setupInk()
    const plain = graph.createNode('RECTANGLE', pageId, { width: 10, height: 10 })
    await expect(call('trace_picture', { id: plain.id })).rejects.toThrow('shows no picture')
  })
})
