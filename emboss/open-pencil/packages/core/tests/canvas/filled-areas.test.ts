import { afterAll, describe, expect, test } from 'bun:test'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import type { VectorNetwork } from '@open-pencil/scene-graph'
import { loopPoints } from '@open-pencil/scene-graph/outline'
import { expectDefined } from '@open-pencil/test-support/assert'

import { areaContains, shapeAreas } from '#core/canvas/filled-areas'
import { pathToNetwork } from '#core/canvas/paths/network'
import { signedArea } from '#core/vector/regions/polygon'

const ck = await getCanvasKit()
const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(10, 10), 'surface'))
afterAll(() => renderer.destroy())

const outline = (svg: string) => expectDefined(ck.Path.MakeFromSVGString(svg), 'path')

/** An ellipse as four curves, turned by `turn` radians round its centre. */
function ellipse(cx: number, cy: number, rx: number, ry: number, turn = 0): string {
  const k = 0.55228475
  const at = (x: number, y: number) => {
    const [px, py] = [x * rx, y * ry]
    return `${cx + px * Math.cos(turn) - py * Math.sin(turn)} ${cy + px * Math.sin(turn) + py * Math.cos(turn)}`
  }
  const quarter = (x: number, y: number) =>
    `C${at(x - y * k, y + x * k)} ${at(-y + x * k, x + y * k)} ${at(-y, x)}`
  return `M${at(1, 0)} ${quarter(1, 0)} ${quarter(0, 1)} ${quarter(-1, 0)} ${quarter(0, -1)} Z`
}

/** What a network's regions enclose: the outer loops less the holes. */
function enclosed(network: VectorNetwork): number {
  return network.regions.reduce((total, { loops }) => {
    const sizes = loops.map((loop) => Math.abs(signedArea(loopPoints(network, loop, 0.001))))
    return total + sizes.reduce((sum, size, index) => (index === 0 ? size : sum - size), 0)
  }, 0)
}

const SCENES: Record<string, string[]> = {
  'three circles': [ellipse(50, 50, 40, 40), ellipse(90, 50, 40, 40), ellipse(70, 85, 40, 40)],
  'a cross of turned ellipses': [
    ellipse(100, 100, 90, 25, 0.3),
    ellipse(100, 100, 90, 25, 1.4),
    ellipse(100, 100, 90, 25, 2.5)
  ],
  'a ring inside a box beside a triangle': [
    'M0 0 H200 V120 H0 Z',
    `${ellipse(80, 60, 50, 50)} ${ellipse(80, 60, 20, 20)}`,
    'M110 -20 L190 60 L110 140 Z'
  ],
  'boxes that share edges': [
    'M0 0 H100 V100 H0 Z',
    'M50 0 H150 V100 H50 Z',
    'M50 50 H100 V150 H50 Z'
  ]
}

describe('shapeAreas', () => {
  test.each(Object.entries(SCENES))('%s divide into areas that add up to each shape', (_, svgs) => {
    const shapes = svgs.map(outline)
    for (const shape of shapes) shape.setFillType(ck.FillType.EvenOdd)
    const areas = shapeAreas(renderer, shapes)
    for (const [index, shape] of shapes.entries()) {
      const own = areas.filter((area) => area.shapes.includes(index))
      const total = own.reduce((sum, area) => sum + enclosed(area.outline), 0)
      const whole = enclosed(pathToNetwork(renderer, shape, { x: 0, y: 0 }))
      expect(Math.abs(total / whole - 1)).toBeLessThan(0.002)
      shape.delete()
    }
    // None is a sliver that no one could pick.
    for (const area of areas) expect(enclosed(area.outline)).toBeGreaterThan(1)
  })

  test('three circles make seven areas, each covered by the right shapes', () => {
    const shapes = SCENES['three circles'].map(outline)
    const areas = shapeAreas(renderer, shapes)
    for (const shape of shapes) shape.delete()
    expect(areas).toHaveLength(7)
    const at = (x: number, y: number) =>
      areas.filter((area) => areaContains(area, { x, y }, 0.1)).map((area) => area.shapes)
    expect(at(70, 60)).toEqual([[0, 1, 2]])
    expect(at(70, 30)).toEqual([[0, 1]])
    expect(at(20, 40)).toEqual([[0]])
    expect(at(0, 0)).toEqual([])
  })

  test('a cross leaves its four arms as areas of their own', () => {
    const shapes = ['M0 40 H100 V60 H0 Z', 'M40 0 H60 V100 H40 Z'].map(outline)
    const areas = shapeAreas(renderer, shapes)
    for (const shape of shapes) shape.delete()
    expect(areas.map((area) => area.shapes)).toEqual([[0], [0], [0, 1], [1], [1]])
  })
})
