import { describe, expect, test } from 'bun:test'

import type { VectorNetwork } from '@open-pencil/scene-graph'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'
import { expectDefined } from '@open-pencil/test-support/assert'

import { nearestPointOnNetwork } from '#core/vector/curve-math'
import { simplifyNetwork } from '#core/vector/simplify'

/** A circle of radius 100 drawn with `count` straight sides. */
function manySided(count: number): VectorNetwork {
  const points = Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2
    return `${100 + 100 * Math.cos(angle)} ${100 + 100 * Math.sin(angle)}`
  })
  return parseSVGPath(`M${points.join(' L')} Z`, 'NONZERO')
}

/** The farthest any point of `from` lies from `to`. */
function strays(from: VectorNetwork, to: VectorNetwork): number {
  return from.vertices.reduce(
    (farthest, { x, y }) =>
      Math.max(farthest, Math.abs(expectDefined(nearestPointOnNetwork(x, y, to, 1000)).distance)),
    0
  )
}

/** Checks that each region's loops run head to tail and close. */
function expectClosedLoops({ regions, segments }: VectorNetwork) {
  for (const loop of regions.flatMap(({ loops }) => loops)) {
    expect(loop.length).toBeGreaterThan(0)
    for (const [index, segment] of loop.entries()) {
      const ends = new Set([segments[segment].start, segments[segment].end])
      const next = segments[loop[(index + 1) % loop.length]]
      expect(ends.has(next.start) || ends.has(next.end)).toBe(true)
    }
  }
}

describe('simplifyNetwork', () => {
  test('draws a many-sided circle with a few curves within the tolerance', () => {
    const circle = manySided(80)
    const simple = simplifyNetwork(circle, 1)
    expect(simple.segments.length).toBeLessThan(12)
    expect(strays(circle, simple)).toBeLessThan(1.5)
    expect(simple.regions).toHaveLength(1)
    expectClosedLoops(simple)
  })

  test('takes more points away the larger the tolerance', () => {
    const wave = parseSVGPath(
      `M0 0 ${Array.from({ length: 60 }, (_, i) => `L${(i + 1) * 5} ${20 * Math.sin((i + 1) / 4)}`).join(' ')}`,
      'NONZERO'
    )
    const counts = [0.2, 2, 30].map((tolerance) => simplifyNetwork(wave, tolerance).segments.length)
    expect(counts[0]).toBeGreaterThan(counts[1])
    expect(counts[1]).toBeGreaterThan(counts[2])
    expect(counts[2]).toBe(1)
  })

  test('keeps corners sharp and straight sides straight', () => {
    const square = parseSVGPath(
      'M50 0 L100 0 L100 50 L100 100 L50 100 L0 100 L0 50 L0 0 Z',
      'NONZERO'
    )
    const simple = simplifyNetwork(square, 1)
    expect(new Set(simple.vertices.map(({ x, y }) => `${x},${y}`))).toEqual(
      new Set(['0,0', '0,100', '100,0', '100,100'])
    )
    expect(simple.vertices).toHaveLength(4)
    expect(simple.segments.every(({ tangentStart: { x, y } }) => x === 0 && y === 0)).toBe(true)
    expectClosedLoops(simple)
  })

  test('keeps branches and the fills of the regions they divide', () => {
    // A square divided down the middle, its outer sides in two parts each.
    const flat = { tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }
    const points = [
      [50, 0],
      [100, 0],
      [100, 50],
      [100, 100],
      [50, 100],
      [0, 100],
      [0, 50],
      [0, 0]
    ]
    const network: VectorNetwork = {
      vertices: points.map(([x, y]) => ({ x, y })),
      segments: [
        ...points.map((_, index) => ({ start: index, end: (index + 1) % 8, ...flat })),
        { start: 4, end: 0, ...flat }
      ],
      regions: [
        { windingRule: 'NONZERO', loops: [[0, 1, 2, 3, 8]] },
        { windingRule: 'NONZERO', loops: [[4, 5, 6, 7, 8]], fills: [] }
      ]
    }
    const simple = simplifyNetwork(network, 1)
    expect(simple.vertices).toHaveLength(6)
    expect(simple.segments).toHaveLength(7)
    expect(simple.regions.map(({ loops }) => loops[0].length)).toEqual([4, 4])
    expect(simple.regions[1].fills).toEqual([])
    expectClosedLoops(simple)
  })

  test('leaves a path that has no points to spare alone', () => {
    const curve = parseSVGPath('M0 0 C50 -50 100 50 150 0', 'NONZERO')
    expect(simplifyNetwork(curve, 5).segments).toEqual(curve.segments)
    expect(simplifyNetwork(manySided(20), 0)).toEqual(manySided(20))
  })
})
