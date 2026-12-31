import { describe, expect, test } from 'bun:test'

import { SceneGraph, type VectorNetwork } from '@open-pencil/scene-graph'

import { getCanvasKit } from '#core/canvaskit'
import { convertScreen, robloxModel } from '#core/io/formats/roblox'
import { directionOf, gradientReach } from '#core/io/formats/roblox/look/gradient'

import { solid } from '../awkward'
import { drawModel } from '../draw'
import { modifier, readModel, type StudioObject } from '../studio'
import { DRAWN_TRUE, MEASURED, readsColumns, type MeasuredGradient } from './studio'

/** The stops of the gradients that were measured, time and transparency. */
const SHOWN_FROM = 0.1995
const SHOWN_TO = 0.7505
const STEPS = [0, 1, 0.199, 1, 0.2, 0, 0.75, 0, 0.751, 1, 1, 1]

const nameOf = ({ width, height, rotation, scale }: MeasuredGradient) =>
  `${width} by ${height}, turned ${rotation}, scale ${scale}`
const cases = MEASURED.map((measured) => [nameOf(measured), measured] as const)

/** The shown pixels of a box along the lines Studio was read on, by what `isShown` says. */
function shownSpans(measured: MeasuredGradient, isShown: (x: number, y: number) => boolean) {
  const { width, height } = measured
  const columns = readsColumns(measured)
  const [across, along] = columns ? [width, height] : [height, width]
  return [0.25, 0.5, 0.75].map((share) => {
    const line = Math.floor(across * share)
    const shown = Array.from({ length: along }, (_, at) => at).filter((at) =>
      columns ? isShown(line, at) : isShown(at, line)
    )
    return [shown[0], shown[shown.length - 1] + 1]
  })
}

/** No end of a span may stand more than a pixel from where Studio had it. */
function expectMeasured(spans: number[][], { shown }: MeasuredGradient) {
  const off = spans.flat().map((at, index) => Math.abs(at - shown.flat()[index]))
  expect({ spans, off: off.every((pixels) => pixels <= 1) }).toEqual({ spans, off: true })
}

describe('a turned gradient ends where Studio ends it', () => {
  test.each(cases)('by the exporter, %s', (_, measured) => {
    const { width, height, rotation, scale } = measured
    const { x, y } = directionOf(rotation)
    const half = gradientReach({ width, height }, { x, y }).side * scale
    const spans = shownSpans(measured, (column, row) => {
      const along = (column + 0.5 - width / 2) * x + (row + 0.5 - height / 2) * y
      const at = 0.5 + along / (2 * half)
      return at > SHOWN_FROM && at < SHOWN_TO
    })
    expectMeasured(spans, measured)
  })

  test.each(cases)('in the drawn model, %s', async (_, measured) => {
    const { width, height } = measured
    const pixels = drawModel(await getCanvasKit(), screenOf(measured), new Map(), width, height)
    const spans = shownSpans(measured, (x, y) => pixels[(y * width + x) * 4 + 3] > 127)
    expectMeasured(spans, measured)
  })
})

function objectOf(
  className: string,
  numbers: Record<string, number[]>,
  children: StudioObject[] = []
): StudioObject {
  const object = { className, name: className, texts: {}, numbers, picture: null, children }
  const placed: StudioObject = { ...object, parent: null }
  for (const child of children) child.parent = placed
  return placed
}

/** The screen that was measured: a white frame of the size with the gradient on it. */
function screenOf({ width, height, rotation, scale }: MeasuredGradient): StudioObject {
  const gradient = objectOf('UIGradient', {
    Type: [0],
    Rotation: [rotation],
    Scale: [scale],
    Color: [0, 1, 1, 1, 0, 1, 1, 1, 1, 0],
    Transparency: STEPS.flatMap((value, index) => (index % 2 === 0 ? [value] : [value, 0]))
  })
  const frame = objectOf(
    'Frame',
    {
      Size: [0, width, 0, height],
      Position: [0, 0, 0, 0],
      AnchorPoint: [0, 0],
      BackgroundColor3: [1, 1, 1],
      BackgroundTransparency: [0]
    },
    [gradient]
  )
  return objectOf('ScreenGui', {}, [frame])
}

function shapeOf(width: number, height: number, points: [number, number][]) {
  const none = { x: 0, y: 0 }
  const segments = points.map((_, start) => ({
    start,
    end: (start + 1) % points.length,
    tangentStart: none,
    tangentEnd: none
  }))
  const vectorNetwork: VectorNetwork = {
    vertices: points.map(([x, y]) => ({ x, y })),
    segments,
    regions: [{ windingRule: 'NONZERO', loops: [segments.map((_, index) => index)] }]
  }
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const frame = graph.createNode('FRAME', page, { name: 'Menu', width: 400, height: 200 })
  graph.createNode('VECTOR', frame.id, {
    name: 'Tab',
    x: 20,
    y: 20,
    width,
    height,
    fills: [solid({ r: 1, g: 1, b: 1, a: 1 })],
    vectorNetwork
  })
  return { graph, frame }
}

describe('a slanted shape is written with the gradient Studio draws true', () => {
  const shapes: [keyof typeof DRAWN_TRUE, number, number, [number, number][]][] = [
    [
      'tab',
      160,
      60,
      [
        [40, 0],
        [160, 0],
        [120, 60],
        [0, 60]
      ]
    ],
    [
      'wideTab',
      300,
      80,
      [
        [40, 0],
        [300, 0],
        [260, 80],
        [0, 80]
      ]
    ],
    [
      'oneEnd',
      160,
      60,
      [
        [0, 0],
        [160, 0],
        [100, 60],
        [0, 60]
      ]
    ],
    [
      'halfBox',
      160,
      60,
      [
        [0, 0],
        [160, 60],
        [0, 60]
      ]
    ],
    [
      'cutCorner',
      160,
      60,
      [
        [0, 0],
        [145, 0],
        [160, 20],
        [160, 60],
        [0, 60]
      ]
    ],
    [
      'twoCorners',
      160,
      60,
      [
        [0, 0],
        [140, 0],
        [160, 20],
        [160, 60],
        [20, 60],
        [0, 40]
      ]
    ]
  ]
  test.each(shapes)('%s', async (name, width, height, points) => {
    const { graph, frame } = shapeOf(width, height, points)
    const { gui } = readModel(robloxModel(await convertScreen(graph, frame.id)))
    const find = (object: StudioObject): StudioObject | undefined =>
      modifier(object, 'UIGradient') ?? object.children.map(find).find((found) => !!found)
    const { Rotation, Scale, Transparency } = find(gui)?.numbers ?? {}
    const shown = Transparency.flatMap((value, index) =>
      index % 3 === 1 && value === 0 ? [Transparency[index - 1]] : []
    )
    const wanted = DRAWN_TRUE[name]
    expect(Rotation[0]).toBeCloseTo(wanted.rotation, 3)
    expect(Scale?.[0] ?? 1).toBeCloseTo(wanted.scale, 3)
    expect(shown[0]).toBeCloseTo(wanted.from, 3)
    expect(shown[shown.length - 1]).toBeCloseTo(wanted.to, 3)
  })
})
