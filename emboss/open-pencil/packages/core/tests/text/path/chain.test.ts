import { describe, expect, test } from 'bun:test'

import type { VectorNetwork } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { defaultTextPathStart, textPathChain, textPathStartNear } from '#core/text/path'

const flat = { tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }

function lines(points: [number, number][], pairs: [number, number][]): VectorNetwork {
  return {
    vertices: points.map(([x, y]) => ({ x, y })),
    segments: pairs.map(([start, end]) => ({ start, end, ...flat })),
    regions: []
  }
}

const order = (network: VectorNetwork) => network.segments.map(({ start, end }) => [start, end])

describe('textPathChain', () => {
  test('orders an open path drawn in any order from left to right', () => {
    const network = lines(
      [
        [100, 0],
        [0, 0],
        [200, 50]
      ],
      [
        [2, 0],
        [1, 0]
      ]
    )
    const chain = expectDefined(textPathChain(network))
    expect(chain.closed).toBe(false)
    expect(order(chain.network)).toEqual([
      [1, 0],
      [0, 2]
    ])
  })

  test('runs a loop clockwise, whichever way it was drawn', () => {
    const corners: [number, number][] = [
      [0, 0],
      [0, 100],
      [100, 100],
      [100, 0]
    ]
    const counterclockwise = lines(corners, [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0]
    ])
    const chain = expectDefined(textPathChain(counterclockwise))
    expect(chain.closed).toBe(true)
    expect(order(chain.network)).toEqual([
      [0, 3],
      [3, 2],
      [2, 1],
      [1, 0]
    ])
  })

  test('takes no path that branches, comes in pieces, or is empty', () => {
    const star: [number, number][] = [
      [0, 0],
      [10, 0],
      [0, 10],
      [10, 10]
    ]
    expect(
      textPathChain(
        lines(star, [
          [0, 1],
          [0, 2],
          [0, 3]
        ])
      )
    ).toBeNull()
    expect(
      textPathChain(
        lines(star, [
          [0, 1],
          [2, 3]
        ])
      )
    ).toBeNull()
    expect(textPathChain(lines(star, []))).toBeNull()
  })
})

describe('where text starts', () => {
  const square = expectDefined(
    textPathChain(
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
    )
  )

  test('at the point nearest a press', () => {
    const start = textPathStartNear(square.network, { x: 103, y: 25 })
    expect(start.startSegment).toBe(1)
    // `t` is the segment's curve parameter: a straight one without handles eases along its length.
    expect(3 * start.tValue ** 2 - 2 * start.tValue ** 3).toBeCloseTo(0.25, 2)
  })

  test('on a loop by alignment, over its top', () => {
    const left = defaultTextPathStart(square, 'LEFT')
    expect([left.startSegment, left.tValue]).toEqual([0, 0])
    const center = defaultTextPathStart(square, 'CENTER')
    expect(center.startSegment).toBe(0)
    expect(center.tValue).toBeCloseTo(0.5, 2)
    const right = defaultTextPathStart(square, 'RIGHT')
    expect(right.startSegment + right.tValue).toBeCloseTo(1, 2)
  })

  test('on an open path by alignment', () => {
    const line = expectDefined(
      textPathChain(
        lines(
          [
            [0, 0],
            [100, 0]
          ],
          [[0, 1]]
        )
      )
    )
    expect(defaultTextPathStart(line, 'LEFT').tValue).toBeCloseTo(0)
    expect(defaultTextPathStart(line, 'CENTER').tValue).toBeCloseTo(0.5)
    expect(defaultTextPathStart(line, 'RIGHT').tValue).toBeCloseTo(1)
  })
})
