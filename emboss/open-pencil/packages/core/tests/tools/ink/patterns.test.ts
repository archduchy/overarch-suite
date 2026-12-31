import { describe, expect, test } from 'bun:test'

import { getTool } from '#core-tests/helpers/tools'

import type { SceneNode } from '@open-pencil/scene-graph'
import { getAbsolutePosition } from '@open-pencil/scene-graph/coordinate'
import { expectDefined } from '@open-pencil/test-support/assert'

import { texture, TEXTURES } from '#core/ink/textures'
import { ToolRefusedError } from '#core/tools/schema'

import { setupInk } from './helpers'

function setupPattern(props: Partial<SceneNode> = {}) {
  const ink = setupInk()
  const { graph, pageId } = ink
  const shape = graph.createNode('RECTANGLE', pageId, {
    x: 300,
    y: 200,
    width: 120,
    height: 80,
    fills: [{ type: 'SOLID', color: { r: 0.8, g: 0.2, b: 0.2, a: 1 }, opacity: 1, visible: true }],
    ...props
  })
  return { ...ink, shape }
}

describe('pattern_fill', () => {
  test('draws dots inside the shape as one vector', async () => {
    const { graph, made, shape, colorsAt } = setupPattern()
    const dots = await made('pattern_fill', {
      id: shape.id,
      pattern: 'HALFTONE',
      size: 10,
      strength: 0.5,
      angle: 0,
      color: '#0000FF'
    })
    expect(dots.type).toBe('VECTOR')
    expect(dots.vectorNetwork?.regions).toHaveLength(1)
    const group = expectDefined(graph.getNode(shape.id)?.parentId, 'group')
    // A dot sits in the middle of the shape, and between four of them its own colour shows.
    expect(
      await colorsAt(
        [group],
        [
          [60, 40],
          [65, 45]
        ]
      )
    ).toEqual(['#0000FF', '#CC3333'])
  })

  test('covers more towards the end of a fade', async () => {
    const { made, shape } = setupPattern()
    const dots = await made('pattern_fill', {
      id: shape.id,
      pattern: 'HALFTONE',
      angle: 0,
      fade: { to: 90, start: 0, end: 1 }
    })
    const loops = expectDefined(dots.vectorNetwork, 'network')
    const widthOf = (first: number) => loops.vertices[first].x - loops.vertices[first + 2].x
    const widths = Array.from({ length: loops.vertices.length / 4 }, (_, dot) => ({
      x: loops.vertices[dot * 4 + 1].x,
      width: widthOf(dot * 4)
    })).toSorted((a, b) => a.x - b.x)
    expect(expectDefined(widths.at(-1), 'dot').width).toBeGreaterThan(widths[0].width * 2)
  })

  test('draws the same lines from the same seed, on a turned shape too', async () => {
    const lines = async (seed: number) => {
      const { graph, made, shape } = setupPattern({ rotation: 30 })
      const drawn = await made('pattern_fill', { id: shape.id, pattern: 'HATCHING', seed })
      const middle = getAbsolutePosition(drawn, graph)
      return { network: drawn.vectorNetwork, middle }
    }
    const first = await lines(3)
    expect(await lines(3)).toEqual(first)
    expect((await lines(4)).network).not.toEqual(first.network)
  })

  test('says how large marks must be when they are too many', async () => {
    const { call, shape } = setupPattern({ width: 4000, height: 4000 })
    const refused = call('pattern_fill', { id: shape.id, pattern: 'HALFTONE', size: 2 })
    await expect(refused).rejects.toThrow(ToolRefusedError)
    await expect(refused).rejects.toThrow('size must be at least')
  })

  test('tears only the sides asked for and puts paper under them', async () => {
    const { graph, call, layer, shape, pageId } = setupPattern({ name: 'Note' })
    const { results } = await call('pattern_fill', {
      id: shape.id,
      pattern: 'TORN_EDGE',
      sides: ['BOTTOM'],
      size: 8
    })
    expect(graph.getNode(shape.id)).toBeUndefined()
    expect(graph.getChildren(pageId).map(({ name }) => name)).toEqual(['Note torn rim', 'Note'])
    const torn = layer(results[0].id)
    expect(torn.y).toBeCloseTo(200, 5)
    expect(torn.fills).toEqual(shape.fills)
    expect(expectDefined(torn.vectorNetwork, 'network').vertices.length).toBeGreaterThan(20)
  })

  test('fills a shape with a material that keeps its colour', async () => {
    const { graph, call, layer, shape } = setupPattern()
    await call('pattern_fill', { id: shape.id, pattern: 'PAPER' })
    const [fill] = layer(shape.id).fills
    expect(fill).toMatchObject({ type: 'IMAGE', imageScaleMode: 'TILE' })
    expect(graph.images.has(String(fill.imageHash))).toBe(true)
  })
})

test('every material goes on over its edges without a seam', () => {
  for (const name of TEXTURES) {
    const { grid } = texture(name, {
      size: 40,
      color: { r: 0.5, g: 0.5, b: 0.5, a: 1 },
      strength: 1,
      seed: 2
    })
    const step = (from: number, to: number, down: boolean) => {
      let total = 0
      const count = down ? grid.width : grid.height
      for (let at = 0; at < count; at++) {
        const [a] = down ? grid.colorAt(at, from) : grid.colorAt(from, at)
        const [b] = down ? grid.colorAt(at, to) : grid.colorAt(to, at)
        total += Math.abs(a - b)
      }
      return total / count
    }
    const middle = Math.floor(grid.width / 2)
    const across = Math.floor(grid.height / 2)
    expect(step(grid.width - 1, 0, false)).toBeLessThan(step(middle, middle + 1, false) * 1.6 + 1)
    expect(step(grid.height - 1, 0, true)).toBeLessThan(step(across, across + 1, true) * 1.6 + 1)
  }
})

test('render gives every facet a colour of its own', async () => {
  const { figma, graph } = setupInk()
  await getTool('render').execute(figma, {
    jsx: `<Vector name="Gem" w={100} h={100} paths={facet([[0,0],[100,0],[100,100],[0,100]], ['#FF0000','#00FF00','#0000FF','#FFFF00'])} />`
  })
  const gem = expectDefined(
    [...graph.getAllNodes()].find(({ name }) => name === 'Gem'),
    'gem'
  )
  expect(gem.type).toBe('VECTOR')
  expect(gem.vectorNetwork?.regions.map(({ fills }) => fills?.length)).toEqual([1, 1])
})
