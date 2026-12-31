import type { TileGrid } from '@open-pencil/pixels'
import type { Fill, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { imageFillMatrix } from '@open-pencil/scene-graph/images'
import MatrixMath from '@open-pencil/scene-graph/matrix'

import type { PaintedImage, PaintedPictures } from '#core/canvas/images/painted'
import {
  drawnWorldMatrix,
  noteSamplingDetail,
  smallestSingularValue
} from '#core/canvas/images/sampling'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import type { PictureStore } from '#core/pixels/store'

import { PictureLevels, keysInside, type Changed } from './levels'
import { RendererTextures } from './textures'

/** A level is used while each of its pixels covers less than this much of a device pixel. */
const SMALLEST_STEP = 0.75
const MAX_LEVEL = 8

/** How many pictures no session paints on keep their smaller copies ready. */
const KEPT_PICTURES = 24

/** The picture being painted: one layer shows it as it grows, before it has a name. */
export interface LivePicture {
  readonly nodeId: string
  /** What is shown: the painted pixels, or with a mask what that leaves of them. */
  levels: PictureLevels
  /** The name of the state its layer shows; what the pixels are between strokes. */
  name: string
  /** Whether the pixels are ahead of `name`, so no other layer may show them. */
  ahead: boolean
  /**
   * Brings the pixels up to date just before `level` of them is drawn. `visible` gives the tiles
   * of that level that are on screen, which come first when there is no time for all.
   */
  settle: (level: number, visible: () => ReadonlySet<number>) => void
}

/** The tiles of level `n` that lie in what the canvas shows; none when that cannot be told. */
function visibleTiles(
  r: SkiaRenderer,
  node: SceneNode,
  graph: SceneGraph,
  fill: Fill,
  { width, height }: TileGrid,
  n: number
): Set<number> {
  const placed = MatrixMath.multiply(
    drawnWorldMatrix(r, node, graph),
    imageFillMatrix(fill, node, width, height)
  )
  const inverse = MatrixMath.invert(placed)
  if (!inverse) return new Set()
  const { x, y, w, h } = r.worldViewport
  const corners = MatrixMath.mapPoints(inverse, [x, y, x + w, y, x, y + h, x + w, y + h])
  const [ax, ay, bx, by, cx, cy, dx, dy] = corners
  const box = {
    x0: Math.floor(Math.min(ax, bx, cx, dx)) >> n,
    y0: Math.floor(Math.min(ay, by, cy, dy)) >> n,
    x1: (Math.ceil(Math.max(ax, bx, cx, dx)) >> n) + 1,
    y1: (Math.ceil(Math.max(ay, by, cy, dy)) >> n) + 1
  }
  return new Set(keysInside(box, Math.max(1, width >> n), Math.max(1, height >> n)))
}

/** Draws a document's painted pictures straight from their pixels. */
export class ShownPictures implements PaintedPictures {
  live: LivePicture | null = null
  /** Longest unused first. */
  private readonly still = new Map<string, PictureLevels>()
  /** Layers other than the painted one that showed its pixels between strokes. */
  private readonly guests = new Set<string>()

  constructor(
    private readonly store: PictureStore,
    private readonly renderers: () => Iterable<SkiaRenderer>
  ) {}

  imageFor(r: SkiaRenderer, node: SceneNode, graph: SceneGraph, fill: Fill): PaintedImage | null {
    const name = fill.type === 'IMAGE' ? fill.imageHash : undefined
    const levels = name ? this.levelsFor(name, node.id) : null
    if (!levels) return null
    const { width, height } = levels.grid
    const textures = RendererTextures.of(r)
    const n = this.levelAt(r, node, graph, fill, levels.grid, textures.largestSide)
    if (levels === this.live?.levels && node.id === this.live.nodeId) {
      this.live.settle(n, () => visibleTiles(r, node, graph, fill, levels.grid, n))
    }
    const image = textures.image(levels, n)
    return image && { image, originalWidth: width, originalHeight: height, withoutMipmaps: true }
  }

  private levelsFor(name: string, nodeId: string): PictureLevels | null {
    const { live } = this
    if (live?.name === name) {
      if (live.nodeId === nodeId) return live.levels
      if (!live.ahead && this.store.has(name)) {
        this.guests.add(nodeId)
        return live.levels
      }
    }
    if (!this.store.has(name)) return null
    const held = this.still.get(name)
    const grid = this.store.get(name)?.grid
    const levels = held ?? (grid ? new PictureLevels(grid) : null)
    if (levels) this.keep(name, levels)
    return levels
  }

  /** The level drawn at the scale the picture lands at, which the recorded drawing then notes. */
  private levelAt(
    r: SkiaRenderer,
    node: SceneNode,
    graph: SceneGraph,
    fill: Fill,
    { width, height }: TileGrid,
    largestSide: number
  ): number {
    let least = 0
    while (Math.max(width, height) >> least > largestSide) least++
    const placed = MatrixMath.multiply(
      drawnWorldMatrix(r, node, graph),
      imageFillMatrix(fill, node, width, height)
    )
    const step = smallestSingularValue(placed)
    if (step <= 0) return least
    const { detailScale } = r.images
    let n = least
    while (n < MAX_LEVEL && step * detailScale * 2 ** n < SMALLEST_STEP) n++
    noteSamplingDetail(r, {
      min: n === MAX_LEVEL ? 0 : SMALLEST_STEP / (step * 2 ** n),
      max: n === least ? Number.POSITIVE_INFINITY : SMALLEST_STEP / (step * 2 ** (n - 1))
    })
    return n
  }

  /** Tells every canvas which pixels of `levels` changed. */
  touch(levels: PictureLevels, changed: Changed): void {
    if (changed.size === 0) return
    const each = levels.touch(changed)
    for (const r of this.renderers()) RendererTextures.of(r).touch(levels, each)
  }

  /** Tells every canvas what changed in level `n` alone. */
  touchLevel(levels: PictureLevels, n: number, changed: Changed): void {
    const each: Changed[] = Array.from({ length: n + 1 }, () => new Map())
    each[n] = changed
    for (const r of this.renderers()) RendererTextures.of(r).touch(levels, each)
  }

  /** Draws `nodeId` again in the next frame. */
  redraw(nodeId: string, graph: SceneGraph): void {
    for (const r of this.renderers()) {
      r.redrawNode(nodeId, graph)
      r.invalidateScenePicture()
    }
  }

  /** Says the live pixels left the state they are named after; layers that shared them let go. */
  leaveState(graph: SceneGraph): void {
    const { live } = this
    if (!live || live.ahead) return
    live.ahead = true
    for (const nodeId of this.guests) this.redraw(nodeId, graph)
    this.guests.clear()
  }

  /** The smaller copies a session starts from, when `name` was shown before. */
  takeStill(name: string): PictureLevels | undefined {
    const levels = this.still.get(name)
    this.still.delete(name)
    return levels
  }

  /** Keeps the pixels of a session that ended, so its last picture is shown without a new upload. */
  keep(name: string, levels: PictureLevels): void {
    const before = this.still.get(name)
    if (before && before !== levels) this.free(before)
    this.still.delete(name)
    this.still.set(name, levels)
    for (const [oldest, old] of this.still) {
      if (this.still.size <= KEPT_PICTURES) return
      this.still.delete(oldest)
      this.free(old)
    }
  }

  /** Lets go of a state's images, as when it leaves the store or its pixels leave memory. */
  forget(name: string): void {
    const levels = this.takeStill(name)
    if (levels) this.free(levels)
  }

  free(levels: PictureLevels): void {
    for (const r of this.renderers()) RendererTextures.of(r).forget(levels)
  }
}
