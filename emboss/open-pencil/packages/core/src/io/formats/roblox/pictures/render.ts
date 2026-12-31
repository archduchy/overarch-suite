import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

import type { CanvasKit } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { intersectVisualBounds, type VisualBounds } from '@open-pencil/scene-graph/geometry'
import { paintOrder } from '@open-pencil/scene-graph/layout'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import type { SkiaRenderer } from '#core/canvas'
import { exportBounds, renderNodesToPixels, type RGBAImage } from '#core/io/formats/raster'
import { rectOf } from '#core/io/formats/roblox/convert/place'
import type { RobloxDoubling, RobloxPicture } from '#core/io/formats/roblox/types'

import { backdropFreePixels } from './backdrop'
import { backdropAround } from './behind'
import { bleedEdges } from './bleed'
import { PictureNames } from './names'
import { encodePNG } from './png'
import { pictureReason, SCENERY_REASON } from './reason'
import { cropped, fittedScale, hidesOverlap, tilesOf, tilingFor, type Tiling } from './tiles'

/** What of a layer a picture shows. */
export type PicturePart =
  /** The layer with all it holds. */
  | { kind: 'whole' }
  /** The same with the layers clipped to it; `ids` are all of these, bottom first. */
  | { kind: 'clipped'; ids: readonly string[] }
  /** Its own fills, strokes, and effects, as if it were opaque. */
  | { kind: 'own' }
  /** Some of what it holds, without its own look, as for a mask and what it masks. */
  | { kind: 'children'; ids: readonly string[] }

export interface PlacedPicture {
  picture: RobloxPicture
  box: Rect
  /** Whether it has fewer pixels than asked for, to fit Roblox's limit. */
  shrunk: boolean
}

type Overrides = Map<SceneNode, Partial<SceneNode>>

/** The pixels at both ends of a layer that it may only partly cover. */
const PART_PIXELS = 2

/** The most pixels drawn to cut one blended layer out of, well below what a raster export holds. */
const MOST_PIXELS = 4096 * 4096

/** Pixels, and the box they fill in the design. */
interface Drawing {
  pixels: RGBAImage
  box: Rect
}

/** What the picture behind everything else is called. */
const SCENERY_NAME = 'Background'

/** A layer that shows nothing of its own, holding `childIds` alone. */
const bareHolder = (childIds: readonly string[]): Partial<SceneNode> => ({
  fills: [],
  strokes: [],
  effects: [],
  opacity: 1,
  blendMode: 'NORMAL',
  childIds: [...childIds]
})

/** Part of a drawing of `box`. */
function cut(whole: RGBAImage, box: Rect, area: Rect): Drawing {
  const across = box.width / whole.width
  const down = box.height / whole.height
  return {
    pixels: cropped(whole, area),
    box: {
      x: box.x + area.x * across,
      y: box.y + area.y * down,
      width: area.width * across,
      height: area.height * down
    }
  }
}

/** The pixels of a drawing of `stage` that `box` touches. */
function pixelsAround(box: Rect, stage: Rect, { width, height }: RGBAImage): Rect {
  const across = width / stage.width
  const down = height / stage.height
  const x = Math.max(0, Math.floor((box.x - stage.x) * across))
  const y = Math.max(0, Math.floor((box.y - stage.y) * down))
  return {
    x,
    y,
    width: Math.min(width, Math.ceil((box.x + box.width - stage.x) * across)) - x,
    height: Math.min(height, Math.ceil((box.y + box.height - stage.y) * down)) - y
  }
}

/** `bounds` out to whole pixels of a drawing of `screen` at `scale`, where that goes on. */
function onPixels(bounds: VisualBounds, screen: VisualBounds, scale: number): VisualBounds {
  const before = (value: number, start: number) =>
    start + Math.floor((value - start) * scale) / scale
  const after = (value: number, start: number, end: number) =>
    Math.min(end, start + Math.ceil((value - start) * scale) / scale)
  return {
    minX: before(bounds.minX, screen.minX),
    minY: before(bounds.minY, screen.minY),
    maxX: after(bounds.maxX, screen.minX, screen.maxX),
    maxY: after(bounds.maxY, screen.minY, screen.maxY)
  }
}

/** Draws layers of the exported copy as pictures, each distinct one once. */
export class PictureBook {
  readonly #byContent = new Map<string, RobloxPicture>()
  readonly #names = new PictureNames()
  readonly #doubling: RobloxDoubling = { helps: false, limited: false }

  constructor(
    private readonly ck: CanvasKit,
    private readonly renderer: SkiaRenderer,
    /** The export's own copy, which drawing one part of a layer changes for a moment. */
    private readonly graph: SceneGraph,
    private readonly pageId: string,
    private readonly screen: SceneNode,
    private readonly scale: number
  ) {}

  get pictures(): RobloxPicture[] {
    return [...this.#byContent.values()]
  }

  get doubling(): RobloxDoubling {
    return { ...this.#doubling }
  }

  /** A part of a layer as a picture, or null when it draws nothing. */
  draw(node: SceneNode, part: PicturePart): PlacedPicture | null {
    return this.#changed(this.#partOverrides(node, part), () => {
      const ids = part.kind === 'clipped' ? [...part.ids] : [node.id]
      const bounds = exportBounds(this.graph, ids)
      if (!bounds) return null
      const box = rectOf(bounds)
      const scale = this.#scaleFor((wanted) => fittedScale(Math.max(box.width, box.height), wanted))
      const pixels = this.#pixels(ids, scale)
      return pixels && this.#placed(node, { pixels, box }, scale, pictureReason(node, part))
    })
  }

  /**
   * The screen but for what stays apart from its scenery, as `without` leaves it out: one
   * picture, or up to four side by side where one would be softer.
   */
  drawScenery(without: ReadonlyMap<SceneNode, Partial<SceneNode>>): PlacedPicture[] {
    return this.#changed(new Map(without), () => {
      const bounds = exportBounds(this.graph, [this.screen.id])
      if (!bounds) return []
      const box = rectOf(bounds)
      const scale = this.#scaleFor((wanted) => tilingFor(box, wanted).scale)
      const tiled = this.#tiles(box, tilingFor(box, this.scale), scale)
      if (tiled) return tiled
      const small = fittedScale(Math.max(box.width, box.height), this.scale)
      return this.#tiles(box, { columns: 1, rows: 1, scale: small }, small) ?? []
    })
  }

  /** The scenery in tiles, or null when the edges between them would show. */
  #tiles(box: Rect, tiling: Tiling, scale: number): PlacedPicture[] | null {
    const whole = this.#pixels([this.screen.id], scale)
    if (!whole) return null
    const tiles = tilesOf(whole, tiling)
    if (tiles.length > 1 && !hidesOverlap(whole, tiles)) return null
    return tiles.flatMap((tile) => {
      const drawing = tiles.length > 1 ? cut(whole, box, tile) : { pixels: whole, box }
      const name = `${SCENERY_NAME} ${tile.side}`.trimEnd()
      return this.#placed(this.screen, drawing, scale, SCENERY_REASON, name) ?? []
    })
  }

  /** The scale of a picture, minding what the other size would give it. */
  #scaleFor(scaleAt: (wanted: number) => number): number {
    const double = scaleAt(2)
    if (double > scaleAt(1)) this.#doubling.helps = true
    if (double < 2) this.#doubling.limited = true
    return scaleAt(this.scale)
  }

  /**
   * A part of a layer that blends with what is behind it, as a picture that shows the same over
   * the same backdrop when it is simply laid on top.
   */
  drawBlended(node: SceneNode, part: PicturePart): PlacedPicture | null {
    const overrides = this.#partOverrides(node, part)
    const together = new Set(part.kind === 'clipped' ? part.ids : [])
    for (const layer of this.#paintedAfter(node))
      if (!together.has(layer.id)) overrides.set(layer, { visible: false })
    for (const holder of this.#holders(node))
      overrides.set(holder, { ...overrides.get(holder), opacity: 1 })
    return this.#changed(overrides, () => {
      const drawn = exportBounds(this.graph, [node.id])
      const screen = exportBounds(this.graph, [this.screen.id])
      const seen = drawn && screen && intersectVisualBounds(drawn, screen)
      if (!seen) return null
      const longest = Math.max(seen.maxX - seen.minX, seen.maxY - seen.minY)
      // Only what the layer's look depends on is drawn: the screen may be far larger than it.
      const needed = backdropAround(this.graph, this.screen, node, seen, screen)
      const largest = Math.sqrt(
        MOST_PIXELS / ((needed.maxX - needed.minX) * (needed.maxY - needed.minY))
      )
      const scale = this.#scaleFor((wanted) =>
        Math.min(fittedScale(longest, wanted, PART_PIXELS), largest)
      )
      const stage = rectOf(onPixels(needed, screen, scale))
      const withLayer = this.#part(stage, scale)
      const without = this.#changed(new Map([[node, { visible: false }]]), () =>
        this.#part(stage, scale)
      )
      if (!withLayer || !without) return null
      const area = pixelsAround(rectOf(seen), stage, withLayer)
      if (area.width <= 0 || area.height <= 0) return null
      const lit = cut(withLayer, stage, area)
      const pixels = backdropFreePixels(lit.pixels, cropped(without, area))
      return this.#placed(node, { pixels, box: lit.box }, scale, pictureReason(node, part))
    })
  }

  /** Runs `job` with nothing cut off by `frames`, as for what is scrolled into them later. */
  async withoutClips<T>(frames: readonly SceneNode[], job: () => Promise<T>): Promise<T> {
    const clipping = frames.filter(({ clipsContent }) => clipsContent)
    const clip = (on: boolean) => {
      for (const frame of clipping) frame.clipsContent = on
      this.#forget(clipping.length > 0)
    }
    clip(false)
    try {
      return await job()
    } finally {
      clip(true)
    }
  }

  #placed(
    node: SceneNode,
    { pixels, box }: Drawing,
    scale: number,
    why: string,
    name = node.name
  ): PlacedPicture | null {
    // Nothing but see-through pixels: Roblox would show nothing either.
    if (!pixels.data.some((value, index) => index % 4 === 3 && value > 0)) return null
    return { picture: this.#kept(node, pixels, why, name), box, shrunk: scale < 1 }
  }

  #kept(node: SceneNode, pixels: RGBAImage, why: string, called: string): RobloxPicture {
    bleedEdges(pixels)
    const { width, height } = pixels
    const key = `${width}x${height}:${bytesToHex(sha256(pixels.data))}`
    const existing = this.#byContent.get(key)
    if (existing) {
      if (!existing.layers.includes(node.id)) existing.layers.push(node.id)
      return existing
    }
    const holder = node.parentId ? this.graph.getNode(node.parentId) : undefined
    const name = this.#names.next(
      called,
      holder && holder.type !== 'CANVAS' ? holder.name : 'Screen'
    )
    const bytes = encodePNG(pixels)
    const picture = { name, file: `${name}.png`, width, height, bytes, why, layers: [node.id] }
    this.#byContent.set(key, picture)
    return picture
  }

  #pixels(ids: readonly string[], scale: number): RGBAImage | null {
    return renderNodesToPixels(this.ck, this.renderer, this.graph, this.pageId, [...ids], {
      scale,
      colorSpace: 'srgb',
      fillsImage: true
    })
  }

  /** What the page shows inside `area`, drawn as a slice marking it would be. */
  #part(area: Rect, scale: number): RGBAImage | null {
    const slice = this.graph.createNode('SLICE', this.pageId, { name: 'Part', ...area })
    try {
      return this.#pixels([slice.id], scale)
    } finally {
      this.graph.deleteNode(slice.id)
    }
  }

  #partOverrides(node: SceneNode, part: PicturePart): Overrides {
    if (part.kind === 'own') return new Map([[node, { childIds: [], opacity: 1 }]])
    if (part.kind === 'children') return new Map([[node, bareHolder(part.ids)]])
    return new Map()
  }

  #holders(node: SceneNode): SceneNode[] {
    const holders: SceneNode[] = []
    let parent = node.parentId ? this.graph.getNode(node.parentId) : undefined
    while (parent && parent.type !== 'CANVAS') {
      holders.push(parent)
      parent = parent.parentId ? this.graph.getNode(parent.parentId) : undefined
    }
    return holders
  }

  /** The layers drawn after `node`, beside it and beside each layer that holds it. */
  #paintedAfter(node: SceneNode): SceneNode[] {
    const after: SceneNode[] = []
    let child = node
    for (const holder of this.#holders(node)) {
      const order = paintOrder(holder)
      const later = order.slice(order.indexOf(child.id) + 1)
      for (const id of later) {
        const painted = this.graph.getNode(id)
        if (painted) after.push(painted)
      }
      child = holder
    }
    return after
  }

  /** Runs `job` with layers changed, then puts them back. */
  #changed<T>(overrides: Overrides, job: () => T): T {
    const before = [...overrides].map(([node, changes]) => {
      const kept: Partial<SceneNode> = {}
      for (const key of Object.keys(changes) as (keyof SceneNode)[])
        Object.assign(kept, { [key]: node[key] })
      Object.assign(node, changes)
      return [node, kept] as const
    })
    this.#forget(before.length > 0)
    try {
      return job()
    } finally {
      for (const [node, kept] of before) Object.assign(node, kept)
      this.#forget(before.length > 0)
    }
  }

  /** Drops what the renderer and the copy remember of layers that just changed. */
  #forget(changed: boolean): void {
    if (!changed) return
    this.graph.clearAbsPosCache()
    this.renderer.nodePaths.clear()
    this.renderer.invalidateAllPictures()
  }
}
