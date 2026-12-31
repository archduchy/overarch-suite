import { omit } from 'es-toolkit'

import type { CanvasKit } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import {
  geometryBlobBounds,
  rectToVisualBounds,
  unionVisualBounds,
  type VisualBounds
} from '@open-pencil/scene-graph/geometry'
import { imageFillMatrix } from '@open-pencil/scene-graph/images'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import type { Size } from '@open-pencil/scene-graph/primitives'
import { textLinesReach } from '@open-pencil/scene-graph/text'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { mapVisualBounds } from '#core/geometry/render-bounds'

import { coveredBy, growMarks } from './covered'
import type { PictureLimit, PicturePlace } from './limits'

/** The most pixels to look at for one place of a picture that repeats or is drawn small. */
const MOST_PIXELS = 8192 * 8192
/** How much finer than the picture its limits are drawn at most, so that no thin one is missed. */
const FINEST = 8
/** What an export at 100 % to 400 % is drawn at. Each has edges that are too thin at the others. */
const EXPORT_SIZES = [2, 4, 6, 8]
const NEAR = 1e-3

const isWhole = (value: number) => Math.abs(value - Math.round(value)) < NEAR

/** Whether every pixel of the picture is one or more whole pixels of an export at 100 %. */
function isOnPixels(toPage: Mat3): boolean {
  const [a, b, x, c, d, y] = toPage
  const isUpright = isWhole(a) && isWhole(d) && Math.abs(b) < NEAR && Math.abs(c) < NEAR
  const isTurned = isWhole(b) && isWhole(c) && Math.abs(a) < NEAR && Math.abs(d) < NEAR
  const size = isUpright ? Math.min(Math.abs(a), Math.abs(d)) : Math.min(Math.abs(b), Math.abs(c))
  return (isUpright || isTurned) && size > 1 - NEAR && isWhole(x) && isWhole(y)
}

const isSharp = (graph: SceneGraph, node: SceneNode, placed: Mat3) =>
  isOnPixels(Matrix.multiply(getWorldMatrix(node, graph), placed))

/**
 * How many pixels of the picture past the edge of what shows have a share in the color of a pixel
 * there, in an export at 100 % or larger, which is drawn at twice its size: with `perUnit` of them
 * to a unit, Skia mixes the two nearest of a version halved until one of its pixels is at least as
 * large as one of the export's, and the pixel at the edge is centred up to 0.75 of it outside.
 */
function mixedPixels(perUnit: number, isRepeating: boolean): number {
  const perPixel = perUnit / 2
  if (isRepeating) return Math.ceil(2.5 + 0.75 * perPixel)
  const halved = 2 ** Math.ceil(Math.log2(Math.max(1, perPixel)) - NEAR)
  return Math.ceil(1.5 * halved + 0.75 * perPixel)
}

/** How far letters are looked for around their lines: a flourish can be as long as the font is large. */
function lettersReach({ type, fontSize, styleRuns }: SceneNode): number {
  if (type !== 'TEXT') return 0
  return styleRuns.reduce((most, { style }) => Math.max(most, style.fontSize ?? 0), fontSize)
}

/** What a layer fills, in its own axes: its box, with paths and lines of text that leave it. */
function filledBox(node: SceneNode): VisualBounds {
  const lines = textLinesReach(node)
  const reach = lettersReach(node)
  const box = {
    minX: -reach,
    minY: lines.minY - reach,
    maxX: node.width + reach,
    maxY: lines.maxY + reach
  }
  const paths = geometryBlobBounds(node.fillGeometry)
  return (paths && unionVisualBounds(box, rectToVisualBounds(paths))) ?? box
}

/** The pixels of the picture's plane to look at: all of the picture, and where it goes on. */
function planeOf({ node, fill }: PicturePlace, size: Size, toPicture: Mat3): VisualBounds {
  const mapped = mapVisualBounds(toPicture, filledBox(node))
  const box = {
    minX: Math.floor(mapped.minX + NEAR),
    minY: Math.floor(mapped.minY + NEAR),
    maxX: Math.ceil(mapped.maxX - NEAR),
    maxY: Math.ceil(mapped.maxY - NEAR)
  }
  const picture = { minX: 0, minY: 0, maxX: size.width, maxY: size.height }
  if (fill.imageScaleMode === 'TILE') return box
  return fill.imageScaleMode === 'FIT' ? picture : (unionVisualBounds(picture, box) ?? picture)
}

const within = (at: number, count: number, isRepeating: boolean) =>
  isRepeating ? ((at % count) + count) % count : Math.min(count - 1, Math.max(0, at))

interface Drawing {
  ck: CanvasKit
  renderer: SkiaRenderer
  graph: SceneGraph
}

/** Adds to `shown` the pixels of a picture that show in one place; false where that can't be told. */
async function addShownIn(
  { ck, renderer, graph }: Drawing,
  place: PicturePlace,
  size: Size,
  shown: Uint8Array
): Promise<boolean> {
  const { node, fill, limits } = place
  const placed = imageFillMatrix(fill, node, size.width, size.height)
  const toPicture = Matrix.invert(placed)
  if (!toPicture) return false
  const isRepeating = fill.imageScaleMode === 'TILE'
  const plane = planeOf(place, size, toPicture)
  const area = { width: plane.maxX - plane.minX, height: plane.maxY - plane.minY }
  const pixels = area.width * area.height
  if (!(pixels > 0)) return pixels === 0
  if (pixels > Math.max(MOST_PIXELS, size.width * size.height)) return false

  const perUnitX = Math.hypot(toPicture[0], toPicture[1])
  const perUnitY = Math.hypot(toPicture[3], toPicture[4])
  const isExact = isSharp(graph, node, placed)
  const mixed = isExact ? 0 : mixedPixels(Math.max(perUnitX, perUnitY), isRepeating)
  const room = Math.floor(Math.sqrt(MOST_PIXELS / pixels))
  const wanted = Math.min(FINEST, Math.ceil(1 / Math.min(perUnitX, perUnitY) - NEAR))
  const finer = Math.max(1, Math.min(wanted, room))

  const through = async (limit: PictureLimit) => {
    const toLayer = Matrix.invert(limit.fromLayer)
    if (!toLayer) return null
    const toArea = Matrix.multiply(Matrix.translated(-plane.minX, -plane.minY), toPicture, toLayer)
    const marks = await coveredBy(ck, renderer, graph, limit, {
      ...area,
      finer,
      ...(isExact && { finerAtEdges: EXPORT_SIZES }),
      toArea
    })
    if (!marks) return null
    const reachX = Math.ceil(limit.reach * perUnitX) + mixed
    growMarks(marks, area, reachX, Math.ceil(limit.reach * perUnitY) + mixed)
    return marks
  }

  let seen: Uint8Array | null = null
  for (const limit of limits) {
    // oxlint-disable-next-line no-await-in-loop -- each holds a byte for every pixel looked at
    const marks = await through(limit)
    if (!marks) return false
    if (!seen) seen = marks
    else for (let at = 0; at < marks.length; at++) seen[at] &= marks[at]
  }
  for (let y = 0, at = 0; y < area.height; y++) {
    const row = within(y + plane.minY, size.height, isRepeating) * size.width
    for (let x = 0; x < area.width; x++, at++)
      if (!seen || seen[at] === 1) shown[row + within(x + plane.minX, size.width, isRepeating)] = 1
  }
  return true
}

/** A layer and all in it, whatever its place in the document: copies in instances are alike. */
function formOf(graph: SceneGraph, id: string): unknown {
  const node = graph.getNode(id)
  if (!node) return null
  const look = omit(node, ['id', 'parentId', 'childIds', 'componentId', 'source', 'overrideKey'])
  return [omit(look, ['instanceOverrides']), node.childIds.map((childId) => formOf(graph, childId))]
}

/** All that decides what shows of a picture in one place, to look at each kind of place once. */
const placeForm = (graph: SceneGraph, { node, fill, limits }: PicturePlace, size: Size) =>
  JSON.stringify([
    fill,
    filledBox(node),
    isSharp(graph, node, imageFillMatrix(fill, node, size.width, size.height)),
    limits.map(({ kind, fromLayer, reach, ids }) => [
      kind,
      [node.width, node.height],
      fromLayer,
      reach,
      ids.map((id) => formOf(graph, id))
    ])
  ])

/**
 * Which pixels of a picture of this size have a part in how the document looks, wherever it shows
 * it: 1 for those, 0 for the ones a mask or the layer below hides everywhere. Null when that can't
 * be told, as when something can't be drawn.
 */
export async function shownPart(
  drawing: Drawing,
  places: readonly PicturePlace[],
  size: Size
): Promise<Uint8Array | null> {
  const shown = new Uint8Array(size.width * size.height)
  const done = new Set<string>()
  for (const place of places) {
    const form = placeForm(drawing.graph, place, size)
    if (done.has(form)) continue
    done.add(form)
    // oxlint-disable-next-line no-await-in-loop -- one renderer draws them one after another
    if (!(await addShownIn(drawing, place, size, shown))) return null
    if (!shown.includes(0)) break
  }
  return shown
}
