import { describe, expect, test } from 'bun:test'

import type { Fill, VectorNetwork, VectorSegment } from '@open-pencil/scene-graph'
import { loopPoints } from '@open-pencil/scene-graph/outline'
import { validateVectorNetwork } from '@open-pencil/scene-graph/vector-network'
import { expectDefined } from '@open-pencil/test-support/assert'

import { faceOutlineAt, networkFaces, toggleFaceAt } from '#core/vector/faces'
import { signedArea } from '#core/vector/regions/polygon'

const zero = { x: 0, y: 0 }
const BLUE: Fill = {
  type: 'SOLID',
  color: { r: 0, g: 0, b: 1, a: 1 },
  opacity: 1,
  visible: true,
  blendMode: 'NORMAL'
}

function line(start: number, end: number): VectorSegment {
  return { start, end, tangentStart: { ...zero }, tangentEnd: { ...zero } }
}

function lines(vertices: [number, number][], segments: [number, number][]): VectorNetwork {
  return {
    vertices: vertices.map(([x, y]) => ({ x, y })),
    segments: segments.map(([start, end]) => line(start, end)),
    regions: []
  }
}

/** A circle of radius `r` round a point, as four curves. */
function circle(cx: number, cy: number, r: number): VectorNetwork {
  const k = r * 0.55228475
  return {
    vertices: [
      { x: cx, y: cy - r },
      { x: cx + r, y: cy },
      { x: cx, y: cy + r },
      { x: cx - r, y: cy }
    ],
    segments: [
      { start: 0, end: 1, tangentStart: { x: k, y: 0 }, tangentEnd: { x: 0, y: -k } },
      { start: 1, end: 2, tangentStart: { x: 0, y: k }, tangentEnd: { x: k, y: 0 } },
      { start: 2, end: 3, tangentStart: { x: -k, y: 0 }, tangentEnd: { x: 0, y: k } },
      { start: 3, end: 0, tangentStart: { x: 0, y: -k }, tangentEnd: { x: -k, y: 0 } }
    ],
    regions: []
  }
}

function joined(...networks: VectorNetwork[]): VectorNetwork {
  const all: VectorNetwork = { vertices: [], segments: [], regions: [] }
  for (const { vertices, segments, regions } of networks) {
    const v = all.vertices.length
    const s = all.segments.length
    all.vertices = [...all.vertices, ...vertices]
    all.segments = [
      ...all.segments,
      ...segments.map((own) => ({ ...own, start: own.start + v, end: own.end + v }))
    ]
    all.regions = [
      ...all.regions,
      ...regions.map((r) => ({ ...r, loops: r.loops.map((loop) => loop.map((i) => i + s)) }))
    ]
  }
  return all
}

function areas(network: VectorNetwork): number[] {
  return network.regions
    .filter(({ fills }) => fills?.length !== 0)
    .map(({ loops }) => loops.map((loop) => Math.abs(signedArea(loopPoints(network, loop, 0.01)))))
    .map(([outer, ...holes]) => Math.round(outer - holes.reduce((a, b) => a + b, 0)))
    .sort((a, b) => a - b)
}

function toggle(network: VectorNetwork, x: number, y: number, layerFilled = true) {
  const result = expectDefined(toggleFaceAt(networkFaces(network), { x, y }, layerFilled), 'face')
  expect(validateVectorNetwork(result.network)).toEqual([])
  return result
}

const SQUARE = () =>
  lines(
    [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100]
    ],
    [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0]
    ]
  )

describe('painting enclosed areas', () => {
  test('an empty closed path fills, and a second click empties it', () => {
    const filled = toggle(SQUARE(), 50, 50)
    expect(filled.filled).toBe(true)
    expect(areas(filled.network)).toEqual([10000])
    const emptied = toggle(filled.network, 50, 50)
    expect(emptied.filled).toBe(false)
    expect(emptied.network.regions).toEqual([{ ...filled.network.regions[0], fills: [] }])
    expect(areas(toggle(emptied.network, 50, 50).network)).toEqual([10000])
    expect(emptied.network.segments).toHaveLength(4)
  })

  test('outside every area there is nothing to fill', () => {
    expect(toggleFaceAt(networkFaces(SQUARE()), { x: 150, y: 50 }, true)).toBeNull()
    const open = lines(
      [
        [0, 0],
        [100, 0],
        [100, 100]
      ],
      [
        [0, 1],
        [1, 2]
      ]
    )
    expect(toggleFaceAt(networkFaces(open), { x: 90, y: 10 }, true)).toBeNull()
  })

  test('a crescent is one area without a hole', () => {
    const [top, bottom] = [6.698729991912842, 93.30126953125]
    const crescent: VectorNetwork = {
      vertices: [
        { x: 75, y: top },
        { x: 50, y: 50 },
        { x: 75, y: bottom },
        { x: 50, y: 100 },
        { x: 0, y: 50 },
        { x: 50, y: 0 }
      ],
      segments: [
        [0, 1, -15.47, 8.93, 0, -17.86],
        [1, 2, 0, 17.86, -15.47, -8.93],
        [2, 3, -7.6, 4.39, 8.78, 0],
        [3, 4, -27.61, 0, 0, 27.61],
        [4, 5, 0, -27.61, -27.61, 0],
        [5, 0, 8.78, 0, -7.6, -4.39]
      ].map(([start, end, ax, ay, bx, by]) => ({
        start,
        end,
        tangentStart: { x: ax, y: ay },
        tangentEnd: { x: bx, y: by }
      })),
      regions: []
    }
    const { faces } = networkFaces(crescent)
    expect(faces.map(({ loops }) => loops.length)).toEqual([1])
    expect(toggle(crescent, 25, 50).filled).toBe(true)
  })

  test('a divider makes two areas, and a loose end inside one makes no difference', () => {
    const network = lines(
      [
        [0, 0],
        [40, 0],
        [100, 0],
        [100, 100],
        [40, 100],
        [0, 100],
        [60, 50],
        [80, 50]
      ],
      [
        [0, 1],
        [1, 2],
        [2, 3],
        [3, 4],
        [4, 5],
        [5, 0],
        [1, 4],
        [6, 7]
      ]
    )
    const one = toggle(network, 20, 50)
    expect(areas(one.network)).toEqual([4000])
    expect(areas(toggle(one.network, 70, 60).network)).toEqual([4000, 6000])
  })

  test('segments that cross get a point only where the filled area needs it', () => {
    const network = lines(
      [
        [0, 0],
        [100, 100],
        [100, 0],
        [0, 100]
      ],
      [
        [0, 1],
        [2, 3],
        [0, 2],
        [1, 3]
      ]
    )
    const { network: filled } = toggle(network, 50, 10)
    expect(areas(filled)).toEqual([2500])
    expect(filled.vertices).toHaveLength(5)
    expect(filled.vertices[4]).toMatchObject({ x: 50, y: 50 })
    expect(filled.segments).toHaveLength(6)
  })

  test('overlapping circles divide into three areas', () => {
    const network = joined(circle(50, 50, 50), circle(100, 50, 50))
    const lens = 2 * 2500 * (Math.PI / 3) - (2500 * Math.sqrt(3)) / 2
    const { network: filled } = toggle(network, 75, 50)
    expect(filled.vertices).toHaveLength(10)
    expect(Math.abs(areas(filled)[0] - lens)).toBeLessThan(5)
    const more = toggle(filled, 20, 50).network
    expect(more.regions).toHaveLength(2)
    expect(more.vertices).toHaveLength(10)
  })

  test('emptying one area of a region leaves the rest filled with its own fills', () => {
    const a = circle(50, 50, 50)
    a.regions = [
      { windingRule: 'NONZERO', loops: [[0, 1, 2, 3]], fills: [BLUE], fillStyleId: 'S:9' }
    ]
    const { network: emptied, filled } = toggle(joined(a, circle(100, 50, 50)), 75, 50)
    expect(filled).toBe(false)
    expect(emptied.regions).toHaveLength(2)
    expect(emptied.regions[0]).toMatchObject({ fills: [BLUE], fillStyleId: 'S:9' })
    expect(emptied.regions[1].fills).toEqual([])
    expect(faceOutlineAt(networkFaces(emptied), { x: 75, y: 50 }, true)?.filled).toBe(false)
    expect(faceOutlineAt(networkFaces(emptied), { x: 20, y: 50 }, true)?.filled).toBe(true)
    expect(faceOutlineAt(networkFaces(emptied), { x: 130, y: 50 }, true)?.filled).toBe(false)
  })

  test('an area round a separate path keeps it as a hole', () => {
    const ring = toggle(joined(SQUARE(), circle(50, 50, 20)), 10, 10).network
    expect(ring.regions[0].loops).toHaveLength(2)
    expect(ring.regions[0].windingRule).toBe('EVENODD')
    expect(Math.abs(areas(ring)[0] - (10000 - Math.PI * 400))).toBeLessThan(5)
    expect(areas(toggle(ring, 50, 50).network)).toHaveLength(2)
  })

  test('two outlines joined by a line are filled without it', () => {
    const network = joined(SQUARE(), {
      ...SQUARE(),
      vertices: SQUARE().vertices.map(({ x, y }) => ({ x: x / 5 + 40, y: y / 5 + 40 }))
    })
    network.segments.push(line(0, 4))
    const { network: ring } = toggle(network, 80, 20)
    expect(areas(ring)).toEqual([9600])
  })

  test('a path ending on another segment closes against it', () => {
    const network = joined(
      SQUARE(),
      lines(
        [
          [30, 0],
          [30, 100]
        ],
        [[0, 1]]
      )
    )
    const { network: filled } = toggle(network, 10, 50)
    expect(areas(filled)).toEqual([3000])
    expect(filled.vertices).toHaveLength(6)
  })

  test('a closed path of a layer without fills takes one, and others stay empty', () => {
    const network = joined(SQUARE(), {
      ...SQUARE(),
      vertices: SQUARE().vertices.map(({ x, y }) => ({ x: x + 200, y }))
    })
    network.regions = [
      { windingRule: 'NONZERO', loops: [[0, 1, 2, 3]] },
      { windingRule: 'NONZERO', loops: [[4, 5, 6, 7]] }
    ]
    const { network: filled, filled: nowFilled } = toggle(network, 50, 50, false)
    expect(nowFilled).toBe(true)
    expect(filled.regions.map(({ fills }) => fills)).toEqual([[], undefined])
    expect(filled.regions[1].loops[0].toSorted()).toEqual([0, 1, 2, 3])
  })
})
