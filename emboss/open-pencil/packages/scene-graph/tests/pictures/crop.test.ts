import { describe, expect, test } from 'bun:test'

import { SceneGraph, type Fill, type SceneNode } from '@open-pencil/scene-graph'
import { getNodeLocalMatrix } from '@open-pencil/scene-graph/coordinate'
import MatrixMath, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import {
  cropChanges,
  cropReshapesLayer,
  isPictureStretched,
  pictureBounds,
  pictureMatrix,
  unstretchedMatrix
} from '@open-pencil/scene-graph/pictures'

const PICTURE = { width: 400, height: 200 }
const HASH = 'a'.repeat(40)

function pictureFill(changes: Partial<Fill> = {}): Fill {
  return {
    type: 'IMAGE',
    color: { r: 0, g: 0, b: 0, a: 1 },
    opacity: 1,
    visible: true,
    imageHash: HASH,
    imageScaleMode: 'FILL',
    ...changes
  }
}

function layer(changes: Partial<SceneNode> = {}, fill: Partial<Fill> = {}) {
  const graph = new SceneGraph()
  const [page] = graph.getPages()
  const node = graph.createNode('RECTANGLE', page.id, {
    x: 30,
    y: 50,
    width: 100,
    height: 100,
    fills: [pictureFill(fill)],
    ...changes
  })
  return { graph, node }
}

/** Where on the canvas the picture's own pixels land. */
function onCanvas(node: SceneNode) {
  const matrix = MatrixMath.multiply(
    getNodeLocalMatrix(node),
    pictureMatrix(node.fills[0], node, PICTURE)
  )
  return MatrixMath.mapPoints(matrix, [0, 0, 400, 0, 400, 200, 130, 70])
}

function expectClose(actual: number[], expected: number[]) {
  expect(actual).toHaveLength(expected.length)
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index], 6))
}

/** How large the picture's own pixels are drawn along its two sides. */
function scales([m00, m01, , m10, m11]: readonly number[]) {
  return [Math.hypot(m00, m10), Math.hypot(m01, m11)]
}

describe('a picture stretched with its layer', () => {
  test.each([0, 90, 30])('gets its proportions back, turned %d degrees', (imageRotation) => {
    const { graph, node } = layer({}, { imageRotation })
    const upright = pictureMatrix(node.fills[0], node, PICTURE)
    expect(isPictureStretched(upright)).toBe(false)
    const crop = { x: 20, y: 10, width: 50, height: 50 }
    graph.updateNode(node.id, cropChanges(graph, node, 0, PICTURE, crop) ?? {})
    expect(isPictureStretched(pictureMatrix(node.fills[0], node, PICTURE))).toBe(false)

    graph.updateNode(node.id, { width: 100 })
    const stretched = pictureMatrix(node.fills[0], node, PICTURE)
    expect(isPictureStretched(stretched)).toBe(true)
    const matrix = unstretchedMatrix(stretched, node)
    const [across, down] = scales(matrix)
    expect(across).toBeCloseTo(down, 6)
    // The same point of the picture is in the middle, and no part of the layer is left empty.
    const middle = { x: node.width / 2, y: node.height / 2 }
    const back = (from: Mat3) => MatrixMath.mapPoint(MatrixMath.invert(from) ?? from, middle)
    expect(back(matrix).x).toBeCloseTo(back(stretched).x, 6)
    expect(back(matrix).y).toBeCloseTo(back(stretched).y, 6)
    const whole = { x: 0, y: 0, width: node.width, height: node.height }
    graph.updateNode(node.id, cropChanges(graph, node, 0, PICTURE, whole, matrix) ?? {})
    expect(isPictureStretched(pictureMatrix(node.fills[0], node, PICTURE))).toBe(false)
  })

  test('is told from one that only got larger', () => {
    const { graph, node } = layer()
    const crop = { x: 0, y: 0, width: 50, height: 50 }
    graph.updateNode(node.id, cropChanges(graph, node, 0, PICTURE, crop) ?? {})
    graph.updateNode(node.id, { width: 120, height: 120 })
    expect(isPictureStretched(pictureMatrix(node.fills[0], node, PICTURE))).toBe(false)
  })
})

describe('cropping a picture', () => {
  test('a filled picture reaches past its layer, a fitted one stays inside', () => {
    const { node } = layer()
    expect(pictureBounds(pictureMatrix(node.fills[0], node, PICTURE), PICTURE)).toEqual({
      x: -50,
      y: 0,
      width: 200,
      height: 100
    })
    const fitted = layer({}, { imageScaleMode: 'FIT' }).node
    expect(pictureBounds(pictureMatrix(fitted.fills[0], fitted, PICTURE), PICTURE)).toEqual({
      x: 0,
      y: 25,
      width: 100,
      height: 50
    })
  })

  const crop = { x: -20, y: 10, width: 90, height: 60 }
  const cases: [string, Partial<SceneNode>, Partial<Fill>][] = [
    ['upright', {}, {}],
    ['turned', { rotation: 33 }, {}],
    ['mirrored', { flipX: true }, {}],
    ['mirrored both ways and turned', { flipX: true, flipY: true, rotation: -70 }, {}],
    ['skewed', { skew: 20, rotation: 15 }, {}],
    ['fitted', { rotation: 10 }, { imageScaleMode: 'FIT' }],
    ['with its picture turned', { rotation: 10 }, { imageRotation: 90 }],
    [
      'cropped before',
      { flipY: true },
      {
        imageScaleMode: 'CROP',
        imageTransform: { m00: 0.25, m01: 0, m02: 0.5, m10: 0, m11: 0.5, m12: 0.25 }
      }
    ]
  ]
  test.each(cases)('the picture stays where it is on a layer that is %s', (_, changes, fill) => {
    const { graph, node } = layer(changes, fill)
    const before = onCanvas(node)
    const cropped = cropChanges(graph, node, 0, PICTURE, crop)
    if (!cropped) throw new Error('No crop')
    graph.updateNode(node.id, cropped)
    const after = graph.getNode(node.id)
    if (!after) throw new Error('No layer')
    expect([after.width, after.height]).toEqual([90, 60])
    expect(after.fills[0].imageScaleMode).toBe('CROP')
    expect(after.fills[0].imageHash).toBe(HASH)
    expectClose(onCanvas(after), before)
  })

  test('a crop can be widened again to the whole picture', () => {
    const { graph, node } = layer()
    const first = cropChanges(graph, node, 0, PICTURE, crop)
    if (first) graph.updateNode(node.id, first)
    const cropped = graph.getNode(node.id)
    if (!cropped) throw new Error('No layer')
    const bounds = pictureBounds(pictureMatrix(cropped.fills[0], cropped, PICTURE), PICTURE)
    const whole = cropChanges(graph, cropped, 0, PICTURE, bounds)
    expect(whole?.width).toBeCloseTo(200)
    expect(whole?.height).toBeCloseTo(100)
    const { m00, m11, m02, m12 } = whole?.fills?.[0].imageTransform ?? {
      m00: 0,
      m11: 0,
      m02: 1,
      m12: 1
    }
    expectClose([m00, m11, m02, m12], [1, 1, 0, 0])
  })

  test('a layer with layers inside, a drawn shape or a set size keeps its own', () => {
    const { graph, node } = layer({ minWidth: 80 })
    expect(cropReshapesLayer(graph, node)).toBe(false)
    expect(Object.keys(cropChanges(graph, node, 0, PICTURE, crop) ?? {})).toEqual(['fills'])
    const [page] = graph.getPages()
    const frame = graph.createNode('FRAME', page.id, { width: 100, height: 100 })
    expect(cropReshapesLayer(graph, frame)).toBe(true)
    graph.createNode('RECTANGLE', frame.id, {})
    expect(cropReshapesLayer(graph, frame)).toBe(false)
    expect(cropReshapesLayer(graph, graph.createNode('STAR', page.id, {}))).toBe(false)
  })

  test('a layer that fills its auto layout frame takes the crop as a fixed size', () => {
    const { graph } = layer()
    const [page] = graph.getPages()
    const frame = graph.createNode('FRAME', page.id, {
      layoutMode: 'HORIZONTAL',
      width: 300,
      height: 100
    })
    const node = graph.createNode('RECTANGLE', frame.id, {
      width: 100,
      height: 100,
      layoutGrow: 1,
      layoutAlignSelf: 'STRETCH',
      fills: [pictureFill()]
    })
    const changes = cropChanges(graph, node, 0, PICTURE, crop)
    expect(changes).toMatchObject({ width: 90, height: 60, layoutGrow: 0 })
    expect(changes?.layoutAlignSelf).not.toBe('STRETCH')
  })
})
