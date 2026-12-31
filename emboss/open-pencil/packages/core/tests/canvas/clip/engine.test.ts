import { afterAll, describe, expect, test } from 'bun:test'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  addLayers,
  drawn,
  HEIGHT,
  largestDifference,
  type Layer,
  measured,
  numbersFrom,
  picture,
  WIDTH
} from './scenes'

const ck = await getCanvasKit()
const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(1, 1)))
afterAll(() => renderer.destroy())

/** How far the canvas is from the pixel engine, for the same layers in a frame without a fill. */
function apart(layers: Layer[]) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const frame = graph.createNode('FRAME', page, { width: WIDTH, height: HEIGHT, fills: [] })
  addLayers(ck, graph, frame.id, layers)
  const { pixels } = drawn(ck, renderer, graph, [frame.id])
  return largestDifference(pixels, measured(layers))
}

const BLENDS = [
  'NORMAL',
  'DARKEN',
  'MULTIPLY',
  'LINEAR_BURN',
  'COLOR_BURN',
  'LIGHTEN',
  'SCREEN',
  'LINEAR_DODGE',
  'COLOR_DODGE',
  'OVERLAY',
  'SOFT_LIGHT',
  'HARD_LIGHT',
  'DIFFERENCE',
  'EXCLUSION',
  'HUE',
  'SATURATION',
  'COLOR',
  'LUMINOSITY'
] as const

/**
 * These modes divide by how little color there is, so one step in the canvas's 8 bits comes out as
 * more. A base that blends so is as far off without anything clipped to it.
 */
const STEEP: Partial<Record<(typeof BLENDS)[number], number>> = { COLOR_DODGE: 2, HUE: 3 }

describe('clipped layers look as the pixel engine mixes them', () => {
  test.each([...BLENDS])('with a clipped layer that blends with %s', (blend) => {
    const next = numbersFrom(2)
    const under = { content: picture(next, true) }
    const base = { content: picture(next) }
    const over = { content: picture(next), blend, clipped: true }
    expect(apart([base, over]).most).toBeLessThanOrEqual(1)
    expect(apart([under, base, over]).most).toBeLessThanOrEqual(1)
    expect(apart([under, base, { ...over, opacity: 0.4 }]).most).toBeLessThanOrEqual(1)
  })

  test.each([...BLENDS])('with a base that blends with %s', (blend) => {
    const next = numbersFrom(3)
    const under = { content: picture(next, true) }
    const base = { content: picture(next), blend }
    const over = { content: picture(next), clipped: true }
    for (const opacity of [1, 0.6])
      expect(apart([under, { ...base, opacity }, over]).most).toBeLessThanOrEqual(STEEP[blend] ?? 1)
  })

  test('with several layers on one base, some see-through or hidden', () => {
    const next = numbersFrom(4)
    const layers: Layer[] = [
      { content: picture(next), opacity: 0.8 },
      { content: picture(next), clipped: true, blend: 'MULTIPLY' },
      { content: picture(next), clipped: true, hidden: true },
      { content: picture(next), clipped: true, opacity: 0.5, blend: 'SCREEN' },
      { content: picture(next), clipped: true, blend: 'OVERLAY' }
    ]
    expect(apart(layers).most).toBeLessThanOrEqual(1)
  })

  test('with a hidden base, which hides what is clipped to it', () => {
    const next = numbersFrom(5)
    const layers: Layer[] = [
      { content: picture(next, true) },
      { content: picture(next), hidden: true },
      { content: picture(next), clipped: true }
    ]
    expect(apart(layers)).toEqual({ most: 0, at: -1 })
    layers[1] = { ...layers[1], hidden: false, opacity: 0 }
    expect(apart(layers)).toEqual({ most: 0, at: -1 })
  })

  test('with nothing below the lowest, which then is the base', () => {
    const next = numbersFrom(6)
    const layers: Layer[] = [
      { content: picture(next), clipped: true },
      { content: picture(next), clipped: true, blend: 'DARKEN' }
    ]
    expect(apart(layers).most).toBeLessThanOrEqual(1)
  })

  test('with groups as the base, clipped, and holding a base of their own', () => {
    const next = numbersFrom(7)
    const run = (): Layer[] => [
      { content: picture(next) },
      { content: picture(next), clipped: true, blend: 'SCREEN' },
      { content: picture(next), opacity: 0.4 }
    ]
    const layers: Layer[] = [
      { content: picture(next, true) },
      { content: run(), opacity: 0.7, blend: 'MULTIPLY' },
      { content: run(), clipped: true, opacity: 0.9 },
      { content: run(), clipped: true, blend: 'DIFFERENCE' }
    ]
    expect(apart(layers).most).toBeLessThanOrEqual(1)
  })

  // The canvas rounds to 8 bits after every layer it puts down, the engine once at the end. That
  // is no matter of clipping, so only clipped layers blend here. SOFT_LIGHT is left to the tests
  // with one layer: it can go below black, which the canvas cuts off before the next layer and
  // the engine doesn't.
  test('in stacks of several bases put together by chance, within 2', () => {
    const blends = BLENDS.filter((blend) => blend !== 'SOFT_LIGHT' && !(blend in STEEP))
    const found = Array.from({ length: 40 }, (_, seed) => {
      const next = numbersFrom(100 + seed)
      const stack = (depth: number): Layer[] =>
        Array.from({ length: 2 + Math.floor(next() * 4) }, () => {
          const isGroup = depth < 2 && next() < 0.25
          const clipped = next() < 0.6
          return {
            content: isGroup ? stack(depth + 1) : picture(next),
            clipped,
            hidden: next() < 0.1,
            // The canvas mixes a group by itself first only when it is see-through or blends.
            opacity: isGroup || next() < 0.5 ? 0.2 + next() * 0.75 : 1,
            blend: clipped ? blends[Math.floor(next() * blends.length)] : 'NORMAL'
          }
        })
      return apart([{ content: picture(next, true) }, ...stack(0)]).most
    })
    expect(found.filter((most) => most > 2)).toEqual([])
    expect(found.filter((most) => most <= 1).length).toBeGreaterThan(found.length / 2)
  })
})
