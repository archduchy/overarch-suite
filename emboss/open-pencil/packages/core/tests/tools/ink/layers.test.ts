import { afterEach, describe, expect, test } from 'bun:test'

import { closeEditors, rgba, setup, shownPixels } from '#core-tests/tools/pixels/helpers'

import type { Fill } from '@open-pencil/scene-graph'
import { colorToHex, parseColor } from '@open-pencil/scene-graph/color'
import { getAbsolutePosition } from '@open-pencil/scene-graph/coordinate'
import { expectDefined } from '@open-pencil/test-support/assert'

import { setupInk } from './helpers'

const paint = (color: string): Fill => ({
  type: 'SOLID',
  color: parseColor(color),
  opacity: 1,
  visible: true
})

const RED = '#FF0000'
const BLUE = '#0000FF'
const GREEN = '#00FF00'

afterEach(closeEditors)

describe('map_colors', () => {
  test('replaces every colour by how bright it is, in steps', async () => {
    const { graph, pageId, call, layer } = setupInk()
    const frame = graph.createNode('FRAME', pageId, { width: 90, height: 30, fills: [] })
    const shades = ['#000000', '#7A7A7A', '#FFFFFF'].map((color, index) =>
      graph.createNode('RECTANGLE', frame.id, {
        x: index * 30,
        width: 30,
        height: 30,
        fills: [paint(color)]
      })
    )
    await call('map_colors', { ids: [frame.id], colors: [BLUE, RED, GREEN], steps: 3 })
    expect(shades.map(({ id }) => colorToHex(layer(id).fills[0].color))).toEqual([BLUE, RED, GREEN])
  })

  test('turns a gradient into flat bands', async () => {
    const { graph, pageId, call, layer } = setupInk()
    const { id } = graph.createNode('RECTANGLE', pageId, {
      width: 100,
      height: 10,
      fills: [
        {
          ...paint(RED),
          type: 'GRADIENT_LINEAR',
          gradientStops: [
            { position: 0, color: parseColor('#000000') },
            { position: 1, color: parseColor('#FFFFFF') }
          ]
        }
      ]
    })
    await call('map_colors', { ids: [id], colors: [BLUE, GREEN], steps: 2 })
    const stops = expectDefined(layer(id).fills[0].gradientStops, 'stops')
    expect(stops.map(({ color }) => colorToHex(color))).toEqual([BLUE, BLUE, GREEN, GREEN])
    expect(stops.map(({ position }) => position)).toEqual([0, 0.5, 0.5, 1])
  })

  test('gives a picture only the new colours, and undo brings the old one back', async () => {
    const { editor, id, call } = setup(64, 48)
    const points = [
      [10, 10],
      [40, 30]
    ]
    await call('paint', { id, action: 'stroke', color: '#FFFFFF', size: 8, strokes: [{ points }] })
    const before = rgba(await shownPixels(editor, id))
    const answer = await call('map_colors', {
      ids: [id],
      colors: ['#000040', RED, GREEN],
      steps: 3
    })
    expect(answer).toEqual({ layers: 1, pictures: 1 })
    const after = rgba(await shownPixels(editor, id))
    const seen = new Set<string>()
    for (let at = 0; at < after.length; at += 4) {
      const [r, g, b, a] = before.subarray(at, at + 4)
      expect(after[at + 3]).toBe(a)
      if (a === 0) continue
      const third = Math.min(2, Math.floor((Math.round(0.3 * r + 0.59 * g + 0.11 * b) / 255) * 3))
      const shown = [...after.subarray(at, at + 3)].join(' ')
      expect(shown).toBe(['0 0 64', '255 0 0', '0 255 0'][third])
      seen.add(shown)
    }
    expect(seen.size).toBeGreaterThan(1)
    editor.undo.undo()
    expect(rgba(await shownPixels(editor, id))).toEqual(before)
  })
})

describe('outline_group', () => {
  const twoOverlapping = () => {
    const ink = setupInk()
    const group = ink.graph.createNode('GROUP', ink.pageId, { x: 50, y: 50, width: 60, height: 40 })
    for (const x of [0, 20])
      ink.graph.createNode('RECTANGLE', group.id, {
        x,
        width: 40,
        height: 40,
        fills: [paint(RED)]
      })
    return { ...ink, group }
  }

  test('draws one line round both shapes, behind them, and none between them', async () => {
    const { graph, group, made, layer, colorsAt } = twoOverlapping()
    const outline = await made('outline_group', {
      ids: [group.id],
      weight: 5,
      color: BLUE,
      corners: 'MITER'
    })
    expect(graph.getChildren(group.id)[0].id).toBe(outline.id)
    expect(layer(group.id)).toMatchObject({ x: 45, y: 45, width: 70, height: 50 })
    expect(outline.vectorNetwork?.vertices).toHaveLength(4)
    expect(
      await colorsAt(
        [group.id],
        [
          [2, 25],
          [35, 2],
          [35, 25],
          [68, 25]
        ]
      )
    ).toEqual([BLUE, BLUE, RED, BLUE])
  })

  test('a second call replaces the outline rather than outlining it', async () => {
    const { graph, group, call, layer } = twoOverlapping()
    await call('outline_group', { ids: [group.id], weight: 5 })
    await call('outline_group', { ids: [group.id], weight: 8 })
    expect(graph.getChildren(group.id)).toHaveLength(3)
    expect(layer(group.id)).toMatchObject({ x: 42, width: 76 })
  })

  test('fills openings when asked, and keeps a gap when asked', async () => {
    const { graph, pageId, made } = setupInk()
    const ring = graph.createNode('ELLIPSE', pageId, {
      width: 100,
      height: 100,
      arcData: { startingAngle: 0, endingAngle: Math.PI * 2, innerRadius: 0.6 },
      fills: [paint(RED)]
    })
    const loops = async (args: Record<string, unknown>) =>
      (await made('outline_group', { ids: [ring.id], ...args })).vectorNetwork?.regions.flatMap(
        (region) => region.loops
      ).length
    expect(await loops({ weight: 4 })).toBe(2)
    expect(await loops({ weight: 4, fill_holes: true })).toBe(1)
    expect(await loops({ weight: 4, gap: 3 })).toBe(4)
  })
})

describe('draw_inside', () => {
  test('shows a drawing only on the shape, under its line, where it was', async () => {
    const { graph, pageId, call, layer, colorsAt } = setupInk()
    const stroke = { ...paint(BLUE), weight: 4, align: 'INSIDE' as const }
    const shape = graph.createNode('ELLIPSE', pageId, {
      name: 'Ball',
      x: 100,
      y: 100,
      width: 100,
      height: 100,
      fills: [paint(RED)],
      strokes: [stroke]
    })
    const stripe = graph.createNode('RECTANGLE', pageId, {
      x: 50,
      y: 140,
      width: 200,
      height: 20,
      fills: [paint(GREEN)]
    })
    const answer = await call('draw_inside', { shape_id: shape.id, ids: [stripe.id] })
    const group = layer(String(answer.id))
    expect(group).toMatchObject({ name: 'Ball', x: 100, y: 100, width: 100, height: 100 })
    expect(getAbsolutePosition(stripe, graph)).toMatchObject({ x: 50, y: 140 })
    expect(
      await colorsAt(
        [group.id],
        [
          [50, 50],
          [50, 20],
          [2, 50],
          [4, 4]
        ]
      )
    ).toEqual([GREEN, RED, BLUE, 'none'])
  })

  test('opens a shape once, and other tools draw into it', async () => {
    const { graph, pageId, call, made, layer } = setupInk()
    const shape = graph.createNode('RECTANGLE', pageId, {
      x: 200,
      y: 300,
      width: 100,
      height: 100,
      fills: [paint(RED)]
    })
    const first = await call('draw_inside', { shape_id: shape.id })
    const again = await call('draw_inside', { shape_id: String(first.id) })
    expect(again).toEqual(first)
    expect((await call('draw_inside', { shape_id: shape.id })).inside).toBe(first.inside)
    const line = await made('draw_ink', {
      parent_id: first.inside,
      lines: [
        {
          points: [
            { x: 180, y: 350 },
            { x: 330, y: 350 }
          ]
        }
      ]
    })
    expect(layer(String(first.id))).toMatchObject({ x: 200, width: 100, height: 100 })
    expect(getAbsolutePosition(line, graph)).toMatchObject({ x: 180, y: 350 })
    expect(layer(String(first.inside)).childIds).toHaveLength(2)
  })
})
