import { describe, expect, test } from 'bun:test'

import { parseColor } from '@open-pencil/scene-graph/color'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { syncComponentsHolding } from '#core/editor/components/sync'
import { solidFill } from '#core/ink/layers'

import { setupInk } from './helpers'

interface Drawn {
  id: string
  name: string
  corners: Vector[]
  vanishing: (Vector | null)[]
}

const frame = { x: 0, y: 0, width: 600, height: 400 }

/** How far `point` lies from the line through `a` and `b`. */
function offLine(a: Vector, b: Vector, { x, y }: Vector): number {
  const [across, down] = [b.x - a.x, b.y - a.y]
  return Math.abs(across * (y - a.y) - down * (x - a.x)) / Math.hypot(across, down)
}

describe('perspective_blocks', () => {
  test('runs the edges of a block to its two vanishing points on the horizon', async () => {
    const { call } = setupInk()
    const answer = await call('perspective_blocks', { frame, blocks: [{ x: 0.5, z: 1, turn: 10 }] })
    const [{ corners, vanishing }] = answer.blocks as Drawn[]
    const [across, away] = vanishing
    if (!across || !away) throw new Error('both should show')
    expect(across.y).toBeCloseTo(160, 1)
    expect(away.y).toBeCloseTo(160, 1)
    for (const [from, to] of [
      [0, 1],
      [3, 2],
      [4, 5]
    ])
      expect(offLine(corners[from], corners[to], across)).toBeLessThan(1)
    expect(offLine(corners[0], corners[3], away)).toBeLessThan(1)
    expect(offLine(corners[1], corners[2], away)).toBeLessThan(1)
    for (const index of [0, 1, 2, 3]) expect(corners[index].x).toBeCloseTo(corners[index + 4].x, 1)
  })

  test('makes what is farther away smaller and draws it first', async () => {
    const { graph, call } = setupInk()
    const answer = await call('perspective_blocks', {
      frame,
      ground: 0,
      turn: 0,
      blocks: [
        { name: 'Near', x: 0, z: -2 },
        { name: 'On top', x: 0, y: 1, z: -2, width: 0.5, depth: 0.5, height: 0.2 },
        { name: 'Far', x: 0, z: 6 }
      ]
    })
    const [near, , far] = answer.blocks as Drawn[]
    const widthOf = ({ corners }: Drawn) => corners[1].x - corners[0].x
    expect(widthOf(far)).toBeLessThan(widthOf(near) / 1.5)
    const names = graph.getChildren(answer.results[0].id).map(({ name }) => name)
    expect(names).toEqual(['Far', 'Near', 'On top'])
  })

  test('draws every solid and says which block reaches behind the eye', async () => {
    const { graph, call } = setupInk()
    const shapes = ['BOX', 'WEDGE', 'CYLINDER', 'CONE', 'SPHERE']
    const answer = await call('perspective_blocks', {
      frame,
      see_through: true,
      blocks: shapes.map((shape, index) => ({ name: shape, shape, x: index * 1.5 - 3, z: 0 }))
    })
    const names = graph.getChildren(answer.results[0].id).map(({ name }) => name)
    for (const shape of shapes) expect(names).toContain(shape)
    const behind = call('perspective_blocks', {
      frame,
      blocks: [{ name: 'Post', x: 0, z: -9 }]
    })
    await expect(behind).rejects.toThrow('"Post" reaches behind the eye')
  })

  test('answers corners that draw_ink takes as they are', async () => {
    const { call } = setupInk()
    const { blocks } = await call('perspective_blocks', { frame, blocks: [{ x: 0, z: 0 }] })
    const [{ corners }] = blocks as Drawn[]
    const drawn = await call('draw_ink', { lines: [{ points: corners.slice(0, 4), closed: true }] })
    expect(drawn.results).toHaveLength(1)
  })

  test('answers further places of the scene', async () => {
    const { call } = setupInk()
    const answer = await call('perspective_blocks', {
      frame,
      turn: 0,
      blocks: [],
      points: [
        { x: 0, y: 1.6, z: 0 },
        { x: 0, z: -20 }
      ]
    })
    expect(answer.points).toEqual([{ x: 300, y: 160 }, null])
  })
})

describe('mirror_layers', () => {
  const red = '#FF0000'
  const blob = [
    { x: 10, y: 20 },
    { x: 60, y: 20 },
    { x: 60, y: 80 },
    { x: 10, y: 80 }
  ]
  const lines = [{ closed: true, points: blob.map((point) => ({ ...point, corner: true })) }]

  test('shows what is drawn in one half on the other side', async () => {
    const { graph, pageId, call, colorsAt } = setupInk()
    const page = graph.createNode('FRAME', pageId, { width: 200, height: 100 })
    const { half } = await call('mirror_layers', {
      parent_id: page.id,
      area: { x: 0, y: 0, width: 200, height: 100 }
    })
    await call('draw_ink', { parent_id: half, fill: red, weight: 1, lines })
    syncComponentsHolding(graph, [String(half)])
    const [left, right, middle] = await colorsAt(
      [page.id],
      [
        [30, 50],
        [170, 50],
        [100, 50]
      ]
    )
    expect(left).toBe(red)
    expect(right).toEqual(left)
    expect(middle).not.toEqual(left)
  })

  test('mirrors layers across a line and keeps them where they are', async () => {
    const { graph, pageId, call, layer } = setupInk()
    const page = graph.createNode('FRAME', pageId, { width: 400, height: 100 })
    const drawn = await call('draw_ink', { parent_id: page.id, fill: red, weight: 1, lines })
    const [{ id }] = drawn.results
    const before = graph.getAbsolutePosition(id)
    const { half, mirrored } = await call('mirror_layers', { ids: [id], line: 100 })
    expect(graph.getAbsolutePosition(id)).toEqual(before)
    const [own, other] = [half, mirrored].map((part) =>
      getAxisAlignedWorldBounds(layer(String(part)), graph)
    )
    expect(own.x + own.width).toBeCloseTo(100)
    expect(other.x).toBeCloseTo(100)
    expect(other.width).toBeCloseTo(own.width)
  })

  test('asks for layers of one parent', async () => {
    const { graph, pageId, call } = setupInk()
    const [a, b] = [0, 1].map(() => graph.createNode('FRAME', pageId, { width: 50, height: 50 }))
    const inner = graph.createNode('RECTANGLE', b.id, { width: 5, height: 5 })
    const apart = call('mirror_layers', { ids: [a.id, inner.id] })
    await expect(apart).rejects.toThrow('one parent')
    await expect(call('mirror_layers', {})).rejects.toThrow('an area to draw in')
  })
})

describe('shade_shape', () => {
  test('shades a shape away from the light, in its own colour and under its line', async () => {
    const { graph, pageId, call, colorsAt, layer } = setupInk()
    const fills = [solidFill(parseColor('#4080C0'))]
    const ball = graph.createNode('ELLIPSE', pageId, { width: 100, height: 100, fills })
    const { id, results } = await call('shade_shape', { shape_id: ball.id, from: 0 })
    expect(results.map(({ name }) => name)).toEqual([
      'Shadow',
      'Deep shadow',
      'Bounce light',
      'Rim light'
    ])
    expect(results.every((part) => layer(part.id).type === 'VECTOR')).toBe(true)
    const [middle, shadow, deep, rim] = await colorsAt(
      [String(id)],
      [
        [50, 50],
        [50, 80],
        [50, 90],
        [50, 1]
      ]
    )
    expect(middle).toBe('#4080C0')
    const blue = (hex: string) => parseColor(hex).b
    expect(blue(shadow)).toBeLessThan(blue(middle))
    expect(blue(deep)).toBeLessThan(blue(shadow))
    expect(blue(rim)).toBeGreaterThan(blue(middle))
  })

  test('takes the light from the page for a turned shape, and replaces what it drew', async () => {
    const { graph, pageId, call, colorsAt } = setupInk()
    const fills = [solidFill(parseColor('#4080C0'))]
    const turned = { width: 100, height: 100, x: 100, y: 0, rotation: 90, fills }
    const tile = graph.createNode('RECTANGLE', pageId, turned)
    const only = { from: 0, deep: 0, bounce: 0, rim: 0, colors: { shadow: '#102030' } }
    const first = await call('shade_shape', { shape_id: tile.id, ...only })
    const second = await call('shade_shape', { shape_id: first.id, ...only, shadow: 0.1 })
    expect(graph.getNode(first.results[0].id)).toBeUndefined()
    expect(second.id).toBe(first.id)
    const at = await colorsAt(
      [String(second.id)],
      [
        [50, 95],
        [50, 80],
        [5, 50]
      ]
    )
    expect(at).toEqual(['#102030', '#4080C0', '#4080C0'])
  })
})
