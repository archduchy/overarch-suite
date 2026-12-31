import { describe, expect, test } from 'bun:test'

import {
  SceneGraph,
  type Fill,
  type SceneNode,
  type Stroke,
  type VectorNetwork
} from '@open-pencil/scene-graph'
import { linearGradientTransform } from '@open-pencil/scene-graph/gradient'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { convertScreen, robloxModel } from '#core/io/formats/roblox'

import { solid } from './awkward'
import { lookDifference } from './compare'
import { readModel } from './studio'

const NAVY = solid({ r: 0.1, g: 0.15, b: 0.4, a: 1 })

/** A closed shape through the points, `x, y` after `x, y`. */
function through(...points: [number, number][]): VectorNetwork {
  const segments = points.map((_, start) => ({
    start,
    end: (start + 1) % points.length,
    tangentStart: { x: 0, y: 0 },
    tangentEnd: { x: 0, y: 0 }
  }))
  return {
    vertices: points.map(([x, y]) => ({ x, y })),
    segments,
    regions: [{ windingRule: 'NONZERO', loops: [segments.map((_, index) => index)] }]
  }
}

function screenWith(type: SceneNode['type'], fields: Partial<SceneNode>) {
  const graph = new SceneGraph()
  const frame = graph.createNode('FRAME', graph.getPages()[0].id, {
    name: 'Menu',
    width: 300,
    height: 200,
    fills: [solid({ r: 0.95, g: 0.85, b: 0.6, a: 1 })]
  })
  graph.createNode(type, frame.id, {
    name: 'Tab',
    x: 60,
    y: 50,
    width: 160,
    height: 60,
    fills: [NAVY],
    ...fields
  })
  return { graph, frame }
}

const shape = (network: VectorNetwork, fields: Partial<SceneNode> = {}) =>
  screenWith('VECTOR', { vectorNetwork: network, ...fields })

describe('a plain slanted shape', () => {
  test.each([
    ['a tab', shape(through([40, 0], [160, 0], [120, 60], [0, 60]))],
    ['a tab leaning back', shape(through([0, 0], [120, 0], [160, 60], [40, 60]))],
    ['one slanted end', shape(through([0, 0], [160, 0], [100, 60], [0, 60]))],
    ['half a box', shape(through([0, 0], [160, 60], [0, 60]))],
    ['a cut corner', shape(through([0, 0], [145, 0], [160, 20], [160, 60], [0, 60]))],
    ['two cut corners', shape(through([0, 0], [140, 0], [160, 20], [160, 60], [20, 60], [0, 40]))],
    ['a turned tab', shape(through([40, 0], [160, 0], [120, 60], [0, 60]), { rotation: 25 })],
    ['a mirrored tab', shape(through([40, 0], [160, 0], [120, 60], [0, 60]), { flipX: true })],
    ['a see-through tab', shape(through([40, 0], [160, 0], [120, 60], [0, 60]), { opacity: 0.5 })],
    ['a box drawn turned', shape(through([30, 0], [100, 70], [70, 100], [0, 30]))]
  ])('is an object as %s', async (_, { graph, frame }) => {
    const screen = await convertScreen(graph, frame.id)
    expect(screen.root.children.map(({ className }) => className)).toEqual(['Frame'])
    expect(screen.pictures).toEqual([])
    expect(readModel(robloxModel(screen)).problems).toEqual([])
    expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
  })

  test.each([
    ['cuts that run two ways', shape(through([80, 0], [160, 60], [0, 60]))],
    ['a corner that goes in', shape(through([0, 0], [160, 0], [120, 30], [160, 60], [0, 60]))],
    [
      'an outline',
      shape(through([40, 0], [160, 0], [120, 60], [0, 60]), {
        strokes: [{ ...solid({ r: 1, g: 0, b: 0, a: 1 }), weight: 3, align: 'CENTER' }]
      })
    ]
  ])('stays a picture with %s', async (_, { graph, frame }) => {
    const { root } = await convertScreen(graph, frame.id)
    expect(root.children.map(({ className }) => className)).toEqual(['ImageLabel'])
  })
})

/** Red to blue from one point of the box to another, as shares of it. */
function fade(from: Vector, to: Vector, width: number, height: number): Fill {
  return {
    type: 'GRADIENT_LINEAR',
    color: { r: 0, g: 0, b: 0, a: 1 },
    opacity: 1,
    visible: true,
    gradientStops: [
      { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
      { position: 1, color: { r: 0, g: 0, b: 1, a: 0.6 } }
    ],
    gradientTransform: linearGradientTransform(from, to, width, height)
  }
}

describe('a gradient outline', () => {
  const outlined = (fill: Fill, fields: Partial<Stroke> = {}) =>
    screenWith('RECTANGLE', {
      cornerRadius: 12,
      strokes: [{ ...fill, weight: 6, align: 'INSIDE', ...fields }]
    })
  test.each([
    ['across', { x: 0, y: 0.5 }, { x: 1, y: 0.5 }, [0, undefined]],
    ['down', { x: 0.5, y: 0 }, { x: 0.5, y: 1 }, [90, undefined]],
    // 45 degrees through the middle of a box of 160 by 60, from corner to corner.
    [
      'slanted',
      { x: 0.5 - 55 / 160, y: 0.5 - 55 / 60 },
      { x: 0.5 + 55 / 160, y: 0.5 + 55 / 60 },
      [45, 110 / 60]
    ]
  ])('that runs %s is a UIStroke with a UIGradient', async (_, from, to, [turn, scale]) => {
    const { graph, frame } = outlined(fade(from, to, 160, 60))
    const screen = await convertScreen(graph, frame.id)
    expect(screen.pictures).toEqual([])
    const stroke = screen.root.children[0].modifiers.find(
      ({ className }) => className === 'UIStroke'
    )
    expect(stroke?.properties).toMatchObject({
      Color: { value: { r: 1, g: 1, b: 1 } },
      Transparency: { value: 0 }
    })
    const [gradient] = stroke?.children ?? []
    expect(gradient.className).toBe('UIGradient')
    expect(gradient.properties.Rotation.value).toBeCloseTo(turn ?? 0, 3)
    if (scale === undefined) expect(gradient.properties.Scale).toBeUndefined()
    else expect(gradient.properties.Scale.value).toBeCloseTo(scale, 3)
    expect(readModel(robloxModel(screen)).problems).toEqual([])
    expect(await lookDifference(graph, frame.id)).toBeLessThan(0.002)
  })
})
