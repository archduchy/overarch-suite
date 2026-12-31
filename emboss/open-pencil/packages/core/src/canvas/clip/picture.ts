import type { CanvasKit } from '@open-pencil/canvaskit'
import { TILE, TILE_BYTES, TileGrid, txOf, tyOf, type Tile } from '@open-pencil/pixels'
import type { Fill, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getNodeLocalMatrix } from '@open-pencil/scene-graph/coordinate'
import { computeImageHash, imageFillMatrix } from '@open-pencil/scene-graph/images'
import { paintOrder } from '@open-pencil/scene-graph/layout'
import { clippedChildren } from '@open-pencil/scene-graph/masks'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import { isClippedToBelow } from '@open-pencil/scene-graph/pictures'
import type { Size } from '@open-pencil/scene-graph/primitives'

import { withOffscreenRenderer } from '#core/canvas/renderer/offscreen'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { renderToPixels } from '#core/io/formats/raster/surface'
import { extractPageContext, findPageId } from '#core/io/subgraph'
import { decodePicture } from '#core/pixels/decode'
import { packPicture } from '#core/pixels/pack'
import { pause } from '#core/pixels/store'
import { prepareGraphFonts } from '#core/text/prepare'

import { lookOf } from './look'
import { clipBase } from './run'

/** The base is drawn in strips of about this many pixels, each some 40 ms of work. */
const STRIP_PIXELS = 1_048_576
/** Tiles made see-through before other work gets its turn. */
const TILES_AT_ONCE = 16
/** A base that is edited while it is drawn is drawn again this often, then without a break. */
const TRIES = 3

interface KnownPicture {
  size: Size
  /**
   * What was made of it for each layer that shows it, with a hash of what its base let through and
   * what that base looked like (`lookOf`).
   */
  made: Map<string, { look: string | null; cover: string; png: Uint8Array }>
}

/** By the picture's bytes, which a copy of the document made for saving has as well. */
const knownPictures = new WeakMap<Uint8Array, KnownPicture>()

/** Lets go of what was made for layers that are gone or not clipped any more. */
function forgetOthers({ made }: KnownPicture, graph: SceneGraph): void {
  for (const id of made.keys()) {
    const node = graph.getNode(id)
    if (!node || !isClippedToBelow(node)) made.delete(id)
  }
}

function baseOf(graph: SceneGraph, node: SceneNode): SceneNode | null {
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined
  const over = parent && clippedChildren(graph, paintOrder(parent))?.over
  for (const [base, clipped] of over ?? [])
    if (clipped.includes(node.id)) return graph.getNode(base) ?? null
  return null
}

/** The picture a fill shows once; none for one that repeats. */
function fileOf(graph: SceneGraph, fill: Fill): Uint8Array | undefined {
  if (fill.type !== 'IMAGE' || fill.imageScaleMode === 'TILE' || !fill.imageHash) return undefined
  return graph.images.get(fill.imageHash)
}

/** How strongly a base covers each pixel of a picture, and a hash of that. */
interface Cover {
  alpha: Uint8Array
  hash: string
}

interface CoverOptions {
  /** Maps the base's parent onto the picture. */
  toPicture: Mat3
  size: Size
  /** Lets other work run between two strips; false when the base looks different after it. */
  goOn: () => Promise<boolean>
}

/** How strongly `base` covers each pixel of a picture; null when it can't be drawn. */
async function drawCover(
  ck: CanvasKit,
  renderer: SkiaRenderer,
  graph: SceneGraph,
  base: SceneNode,
  { toPicture, size: { width, height }, goOn }: CoverOptions
): Promise<Cover | 'changed' | null> {
  const pageId = findPageId(graph, base.id)
  if (!pageId) return null
  const alone = extractPageContext(graph, pageId, [base.id], {
    shareTables: true,
    shareNodes: true
  })
  // Under an id of its own, or the renderer would keep this form of it for the layer itself.
  const id = `${base.id}|clip-base`
  alone.nodes.set(id, { ...clipBase(base).body, id, parentId: pageId, blendMode: 'NORMAL' })
  const page = alone.getNode(pageId)
  if (!page) return null
  alone.nodes.set(pageId, { ...page, childIds: [id] })

  const alpha = new Uint8Array(width * height)
  const hashes: string[] = []
  const strip = Math.max(1, Math.floor(STRIP_PIXELS / width))
  const drawStrip = (top: number) =>
    renderToPixels(ck, renderer, {
      graph: alone,
      pageId,
      width,
      height: Math.min(strip, height - top),
      setup: (canvas) => {
        canvas.clear(ck.TRANSPARENT)
        canvas.translate(0, -top)
        canvas.concat(toPicture)
      }
    })
  try {
    for (let top = 0; top < height; top += strip) {
      // oxlint-disable-next-line no-await-in-loop -- strip after strip, so the window stays usable
      if (top > 0 && !(await goOn())) return 'changed'
      const pixels = renderer.withoutTextEdit(() => drawStrip(top))
      if (!pixels) return null
      const at = top * width
      for (let i = 3, to = at; i < pixels.data.length; i += 4, to++) alpha[to] = pixels.data[i]
      hashes.push(computeImageHash(alpha.subarray(at, at + strip * width)))
    }
  } finally {
    renderer.invalidateNodePicture(id)
    renderer.invalidateVectorPath(id)
  }
  return { alpha, hash: hashes.join(',') }
}

/**
 * How strongly `base` covers a picture as it is now, with breaks between the strips. One of
 * which can't be told whether it changed is drawn without any, as an edit in one would give the
 * strips two forms of it.
 */
async function coverOf(
  ck: CanvasKit,
  renderer: SkiaRenderer,
  graph: SceneGraph,
  base: SceneNode,
  place: Pick<CoverOptions, 'toPicture' | 'size'>
): Promise<{ cover: Cover; look: string | null } | null> {
  for (let tries = 1; ; tries++) {
    const look = lookOf(renderer, graph, base, place.toPicture)
    const goOn = async () => {
      if (look === null || tries > TRIES) return true
      await pause()
      return (
        graph.getNode(base.id) === base && lookOf(renderer, graph, base, place.toPicture) === look
      )
    }
    // oxlint-disable-next-line no-await-in-loop -- only again when it was changed meanwhile
    const cover = await drawCover(ck, renderer, graph, base, { ...place, goOn })
    if (cover !== 'changed') return cover && { cover, look }
  }
}

/** A tile as see-through as `alpha`, a whole picture's, makes it; none when nothing is left. */
function coveredTile(tile: Tile, key: number, { width, height }: Size, alpha: Uint8Array) {
  const left = txOf(key) * TILE
  const top = tyOf(key) * TILE
  const columns = Math.min(TILE, width - left)
  const rows = Math.min(TILE, height - top)
  const out: Tile = new Uint8ClampedArray(TILE_BYTES)
  let isEmpty = true
  for (let y = 0; y < rows; y++) {
    const row = (top + y) * width + left
    for (let x = 0; x < columns; x++) {
      const at = (y * TILE + x) * 4
      const seen = Math.round((tile[at + 3] * alpha[row + x]) / 255)
      if (seen === 0) continue
      isEmpty = false
      out[at] = tile[at]
      out[at + 1] = tile[at + 1]
      out[at + 2] = tile[at + 2]
      out[at + 3] = seen
    }
  }
  return isEmpty ? null : out
}

/** `picture` as see-through as `alpha` makes it, with nothing left where it can't be seen. */
async function covered(picture: TileGrid, alpha: Uint8Array): Promise<TileGrid> {
  const out = new TileGrid(picture.width, picture.height)
  let done = 0
  for (const [key, tile] of picture.tiles) {
    // oxlint-disable-next-line no-await-in-loop -- piece by piece, so the window stays usable
    if (++done % TILES_AT_ONCE === 0) await pause()
    const left = coveredTile(tile, key, picture, alpha)
    if (left) out.tiles.set(key, left)
  }
  return out
}

/**
 * The picture in fill `index` of a layer as the layer it is clipped to lets it through, for files
 * that programs without clipped layers open: a PNG of the picture's own size and colors. Null when
 * there is no layer below, and for a picture that repeats or can't be read. The document stays as
 * it is. A second call with nothing changed gives the same PNG without making it again.
 *
 * `renderer` is the one to draw with, such as the editor's; without it one is made for this.
 */
export async function drawClippedPicture(
  ck: CanvasKit,
  graph: SceneGraph,
  nodeId: string,
  index: number,
  renderer?: SkiaRenderer
): Promise<Uint8Array | null> {
  const node = graph.getNode(nodeId)
  const fill = node?.fills[index]
  const file = fill && fileOf(graph, fill)
  const base = node && baseOf(graph, node)
  if (!file || !base) return null

  let known = knownPictures.get(file)
  let picture: TileGrid | null = null
  if (!known) {
    picture = await decodePicture(file, ck)
    if (!picture) return null
    known = { size: { width: picture.width, height: picture.height }, made: new Map() }
    knownPictures.set(file, known)
  }
  forgetOthers(known, graph)
  const { size } = known
  const toPicture = Matrix.invert(
    Matrix.multiply(getNodeLocalMatrix(node), imageFillMatrix(fill, node, size.width, size.height))
  )
  if (!toPicture) return null
  const before = known.made.get(nodeId)
  const look = renderer ? lookOf(renderer, graph, base, toPicture) : null
  if (before && look !== null && before.look === look) return before.png

  const drawn = renderer
    ? await coverOf(ck, renderer, graph, base, { toPicture, size })
    : await withOffscreenRenderer(ck, async (own) => {
        await prepareGraphFonts(graph, [base.id])
        own.syncFontGeneration()
        return coverOf(ck, own, graph, base, { toPicture, size })
      })
  if (!drawn) return null

  const { cover } = drawn
  if (before?.cover === cover.hash) {
    before.look = drawn.look
    return before.png
  }
  picture ??= await decodePicture(file, ck)
  if (!picture) return null
  const png = await packPicture(await covered(picture, cover.alpha))
  known.made.set(nodeId, { look: drawn.look, cover: cover.hash, png })
  return png
}
