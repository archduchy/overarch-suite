import { expect } from 'bun:test'

import pixelmatch from 'pixelmatch'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds, getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { isLayerContainer } from '@open-pencil/scene-graph/node-defaults'
import type { Rect } from '@open-pencil/scene-graph/primitives'
import { expectDefined } from '@open-pencil/test-support/assert'

import { getCanvasKit } from '#core/canvaskit'
import { renderNodesToPixels, withHeadlessExport } from '#core/io/formats/raster'
import {
  convertScreen,
  robloxModel,
  type RobloxBackgroundMode,
  type RobloxObject,
  type RobloxScreen
} from '#core/io/formats/roblox'
import { hasNativeShape } from '#core/io/formats/roblox/convert/looks'
import { robloxFont, robloxTextWidth } from '#core/io/formats/roblox/fonts'

import { drawModel } from './draw'
import { drawnChildren, layOut, readModel, type StudioObject } from './studio'

/** A screen as large as the design and one of another shape, where a design often drifts. */
export const SCREENS = [
  { width: 1366, height: 768 },
  { width: 812, height: 1200 }
] as const

/** The exported objects beside what the file says of them. */
function pairs(object: RobloxObject, saved: StudioObject): [RobloxObject, StudioObject][] {
  const children = drawnChildren(saved)
  expect(children.map(({ name }) => name)).toEqual(object.children.map(({ name }) => name))
  return [
    [object, saved],
    ...object.children.flatMap((child, index) => pairs(child, children[index]))
  ]
}

const TOLERANCE = 0.6
const EXACT = 0.000001

/** Whether a layer stands as Roblox's boxes do, neither turned, slanted, nor mirrored. */
const upright = (graph: SceneGraph, node: SceneNode) => {
  const [a, b, , c, d] = getWorldMatrix(node, graph)
  return Math.abs(b) < EXACT && Math.abs(c) < EXACT && Math.abs(a) === 1 && Math.abs(d) === 1
}

/** Whether a layer's box is its object's; a line's is flat, and its object as thick as its stroke. */
const isBoxLayer = (node: SceneNode) =>
  isLayerContainer(node) || (hasNativeShape(node) && node.type !== 'LINE')

function expectNear(actual: Rect, wanted: Rect, name: string) {
  const off = (['x', 'y', 'width', 'height'] as const).filter(
    (side) => Math.abs(actual[side] - wanted[side]) > TOLERANCE
  )
  expect(off.map((side) => `${name} ${side}: ${actual[side]}, not ${wanted[side]}`)).toEqual([])
}

/**
 * Reads the exported file again and checks that every object stands, in design pixels, where the
 * design has it, on each of `SCREENS`.
 */
export function expectPlaces(graph: SceneGraph, nodeId: string, screen: RobloxScreen): void {
  const { gui, problems } = readModel(robloxModel(screen))
  expect(problems).toEqual([])
  const node = expectDefined(graph.getNode(nodeId), 'the exported layer')
  const origin = getAxisAlignedWorldBounds(node, graph)
  const [frame] = drawnChildren(gui)
  const all = pairs(screen.root, frame)
  for (const { width, height } of SCREENS) {
    const boxes = layOut(gui, width, height)
    const outer = expectDefined(boxes.get(frame), 'the screen')
    const scale = Math.min(width / screen.root.box.width, height / screen.root.box.height)
    expect(outer.width).toBeCloseTo(screen.root.box.width * scale, 1)
    expect(outer.height).toBeCloseTo(screen.root.box.height * scale, 1)
    expect(outer.x).toBeCloseTo((width - outer.width) / 2, 1)
    expect(outer.y).toBeCloseTo((height - outer.height) / 2, 1)
    for (const [object, saved] of all) {
      const box = expectDefined(boxes.get(saved), object.name)
      const inDesign = {
        x: (box.x - outer.x) / scale,
        y: (box.y - outer.y) / scale,
        width: box.width / scale,
        height: box.height / scale
      }
      const { x, y } = screen.root.box
      expectNear(inDesign, { ...object.box, x: object.box.x - x, y: object.box.y - y }, object.name)
      // The design's own box, for all that is one layer's upright box; a cut shape's is its own.
      const layer = graph.getNode(object.nodeId)
      if (object.role === 'box' && layer && isBoxLayer(layer) && upright(graph, layer)) {
        const bounds = getAxisAlignedWorldBounds(layer, graph)
        expectNear(
          inDesign,
          { ...bounds, x: bounds.x - origin.x, y: bounds.y - origin.y },
          `${object.name} in the design`
        )
      }
    }
  }
}

/** The screen as the canvas draws it and as Roblox would draw the exported one, as RGBA pixels. */
export async function drawnBothWays(
  graph: SceneGraph,
  nodeId: string,
  background: RobloxBackgroundMode
) {
  // Text comes as pictures here, as this machine has none of Roblox's fonts to draw it with.
  const screen = await convertScreen(graph, nodeId, { text: 'pictures', background })
  const { width, height } = screen.root.box
  const node = expectDefined(graph.getNode(nodeId), 'the exported layer')
  const page = expectDefined(node.parentId, 'its page')
  const ours = await withHeadlessExport(async (renderer, ck) => {
    await renderer.prepareForExport(graph, page, [nodeId])
    return renderNodesToPixels(ck, renderer, graph, page, [nodeId], { scale: 1 })
  })
  const pixels = expectDefined(ours, 'the canvas picture')
  const { gui } = readModel(robloxModel(screen))
  const pictures = new Map(screen.pictures.map(({ name, bytes }) => [name, bytes]))
  const theirs = drawModel(await getCanvasKit(), gui, pictures, Math.ceil(width), Math.ceil(height))
  expect([pixels.width, pixels.height]).toEqual([Math.ceil(width), Math.ceil(height)])
  return { width: pixels.width, height: pixels.height, canvas: pixels.data, roblox: theirs }
}

/** The share of pixels that differ between the canvas's screen and the exported one, redrawn. */
export async function lookDifference(
  graph: SceneGraph,
  nodeId: string,
  background: RobloxBackgroundMode = 'parts'
): Promise<number> {
  const { width, height, canvas, roblox } = await drawnBothWays(graph, nodeId, background)
  const different = pixelmatch(canvas, roblox, undefined, width, height, { threshold: 0.1 })
  return different / (width * height)
}

/**
 * How far the exported screen's outermost rows and columns are off the canvas's, each on average,
 * as the most of the four: a pale or dark line down one side is nothing among all pixels.
 */
export async function edgeDifference(
  graph: SceneGraph,
  nodeId: string,
  background: RobloxBackgroundMode
): Promise<number> {
  const { width, height, canvas, roblox } = await drawnBothWays(graph, nodeId, background)
  const off = (pixel: number) => {
    let most = 0
    for (let at = pixel * 4; at < pixel * 4 + 4; at++)
      most = Math.max(most, Math.abs(canvas[at] - roblox[at]))
    return most
  }
  const mean = (count: number, pixelAt: (index: number) => number) =>
    Array.from({ length: count }, (_, index) => off(pixelAt(index))).reduce((a, b) => a + b) / count
  return Math.max(
    mean(width, (x) => x),
    mean(width, (x) => (height - 1) * width + x),
    mean(height, (y) => y * width),
    mean(height, (y) => y * width + width - 1)
  )
}

/**
 * Checks that Roblox, which sets a label's text as large as its box allows, sets it at the size
 * meant and breaks no line of it.
 */
export function expectTextFits(screen: RobloxScreen): void {
  const { gui } = readModel(robloxModel(screen))
  const [frame] = drawnChildren(gui)
  for (const [object, saved] of pairs(screen.root, frame)) {
    const facts = object.text
    if (!facts) continue
    const lines = facts.text.split('\n')
    expect(lines).toHaveLength(facts.lines)
    const [height] = saved.numbers.TextSize
    expect(lines.length * height * saved.numbers.LineHeight[0]).toBeCloseTo(object.box.height, 2)
    const { weight, italic } = expectDefined(
      object.properties.FontFace.type === 'Font' ? object.properties.FontFace.value : null,
      'the font'
    )
    const font = { ...robloxFont(facts.font, weight, italic) }
    for (const line of lines)
      expect(robloxTextWidth(font, line) * facts.size).toBeLessThanOrEqual(object.box.width)
  }
}
