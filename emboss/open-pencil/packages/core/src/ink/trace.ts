import {
  areaOf,
  traceAreas,
  type PixelPoint,
  type TileGrid,
  type TraceSource
} from '@open-pencil/pixels'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { colorToHex } from '@open-pencil/scene-graph/color'
import { imageFillMatrix } from '@open-pencil/scene-graph/images'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import { transformVectorNetwork } from '@open-pencil/scene-graph/vector-network'

import type { PictureFill } from '#core/pixels/placement'
import { ToolRefusedError } from '#core/tools/schema'
import { tracedNetwork } from '#core/vector/trace'

import { addDrawing, besideLayer, drawnOn, solidFill } from './layers'

export interface Trace {
  colors: number
  /** How far the outlines may stray, in pixels of the picture. */
  tolerance: number
  smallest: number
  /** Whether the colour round the edge of the picture is drawn too. */
  background: boolean
  /** One layer for each shape rather than for each colour. */
  split: boolean
}

/** The longest side a picture is traced at; a larger one is made smaller first. */
const LONGEST = 1600

/** The most shapes one picture may give, each a layer of its own. */
const MOST_SHAPES = 500

/**
 * The part of a picture its layer shows, at a size it is traced at, and what takes its pixels to
 * the layer's own axes.
 */
function shownPixels(
  grid: TileGrid,
  node: SceneNode,
  { fill }: PictureFill
): { source: TraceSource; matrix: Mat3 } {
  const placed = imageFillMatrix(fill, node, grid.width, grid.height)
  const inverse = Matrix.invert(placed)
  if (!inverse) throw new ToolRefusedError(`"${node.name}" is squeezed flat`)
  const [one, other] = [
    { x: 0, y: 0 },
    { x: node.width, y: node.height }
  ].map((corner) => Matrix.mapPoint(inverse, corner))
  const [left, right] = shownSpan(one.x, other.x, grid.width)
  const [top, bottom] = shownSpan(one.y, other.y, grid.height)
  if (left >= right || top >= bottom)
    throw new ToolRefusedError(`"${node.name}" shows no part of its picture`)
  const step = Math.ceil(Math.max(right - left, bottom - top) / LONGEST)
  const width = Math.ceil((right - left) / step)
  const height = Math.ceil((bottom - top) / step)
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      pixels.set(meanColor(grid, left + x * step, top + y * step, step), (y * width + x) * 4)
  const matrix = Matrix.multiply(placed, [step, 0, left, 0, step, top, 0, 0, 1])
  return { source: { pixels, width, height }, matrix }
}

/** The whole pixels between two places along a picture's side, those shown in part too. */
function shownSpan(a: number, b: number, side: number): [from: number, to: number] {
  // A place that rounding put a hair past a pixel's edge does not show the next pixel.
  const from = Math.floor(Math.min(a, b) + 1e-3)
  const to = Math.ceil(Math.max(a, b) - 1e-3)
  return [Math.max(0, from), Math.min(side, to)]
}

/** The mean colour of a square of pixels, each weighing as much as it shows. */
function meanColor(grid: TileGrid, left: number, top: number, side: number): number[] {
  if (side === 1) return grid.colorAt(left, top)
  const sum = [0, 0, 0]
  let shown = 0
  for (let y = top; y < top + side; y++)
    for (let x = left; x < left + side; x++) {
      const color = grid.colorAt(x, y)
      const alpha = color[3]
      shown += alpha
      for (let channel = 0; channel < 3; channel++) sum[channel] += color[channel] * alpha
    }
  if (shown === 0) return [0, 0, 0, 0]
  return [...sum.map((value) => value / shown), shown / side ** 2]
}

function isInside(point: PixelPoint, loop: readonly PixelPoint[]): boolean {
  let inside = false
  for (const [index, a] of loop.entries()) {
    const b = loop[(index + 1) % loop.length]
    if (a.y > point.y === b.y > point.y) continue
    if (point.x < a.x + ((point.y - a.y) / (b.y - a.y)) * (b.x - a.x)) inside = !inside
  }
  return inside
}

/** The loops of one colour, those of each shape together: its outline and the holes in it. */
function shapesIn(loops: readonly PixelPoint[][]): PixelPoint[][][] {
  const outlines = loops
    .filter((loop) => areaOf(loop) > 0)
    .toSorted((a, b) => areaOf(a) - areaOf(b))
    .map((loop) => [loop])
  for (const hole of loops) {
    if (areaOf(hole) > 0) continue
    outlines.find(([outline]) => isInside(hole[0], outline))?.push(hole)
  }
  return outlines.toReversed()
}

/** Draws a layer's picture as shapes of few colours and few points, in a group over the layer. */
export function tracePicture(
  graph: SceneGraph,
  node: SceneNode,
  picture: PictureFill,
  grid: TileGrid,
  { colors, tolerance, smallest, background, split }: Trace
): { group: SceneNode; layers: SceneNode[]; points: number } {
  const { source, matrix } = shownPixels(grid, node, picture)
  const traced = traceAreas(source, { colors, smallest })
    .filter((layer) => background || !layer.background)
    .flatMap(({ color, loops }) =>
      (split ? shapesIn(loops) : [loops]).map((shape) => ({
        color,
        network: tracedNetwork(shape, tolerance)
      }))
    )
    .filter(({ network }) => network.regions.length > 0)
  if (traced.length === 0) throw new ToolRefusedError('Nothing to trace: the picture is empty')
  if (traced.length > MOST_SHAPES)
    throw new ToolRefusedError(
      `This gives ${traced.length} shapes, more than ${MOST_SHAPES}: raise smallest, or leave split off`
    )
  const place = besideLayer(graph, node, true)
  const group = graph.createNode('GROUP', place.parentId, { name: `${node.name} traced` })
  if (place.index !== undefined) graph.insertChildAt(group.id, place.parentId, place.index)
  const layers = traced.map(({ color: [r, g, b], network }) => {
    const own = transformVectorNetwork(matrix, network)
    const color = { r: r / 255, g: g / 255, b: b / 255, a: 1 }
    const props = { name: colorToHex(color), fills: [solidFill(color)] }
    const drawn = drawnOn(graph, node, group.id, own)
    return addDrawing(graph, { parentId: group.id }, drawn, props)
  })
  const points = traced.reduce((sum, { network }) => sum + network.vertices.length, 0)
  return { group, layers, points }
}
