import type { Image } from '@open-pencil/canvaskit'
import type { Fill, SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'

/** A painted picture as the canvas shows it: its pixels, or a smaller copy of them. */
export interface PaintedImage {
  /** Stays the picture's; whoever draws it does not free it. */
  image: Image
  originalWidth: number
  originalHeight: number
  /** It has none: its smaller copies are images of their own, picked before drawing. */
  withoutMipmaps?: true
}

/** Draws the painted pictures of one document from their pixels, without making files of them. */
export interface PaintedPictures {
  /** What `fill` shows on `node`, or null to draw the image as any other. */
  imageFor(r: SkiaRenderer, node: SceneNode, graph: SceneGraph, fill: Fill): PaintedImage | null
}

/** The textures painted pictures keep in one renderer's GPU context. */
export interface PaintedTextures {
  release(): void
}

const shown = new WeakMap<SceneGraph, PaintedPictures>()

export function showPaintedPictures(graph: SceneGraph, pictures: PaintedPictures): void {
  shown.set(graph, pictures)
}

/**
 * The painted picture to draw for `fill`. Only a frame of the canvas has one: exports, thumbnails
 * and other surfaces draw the picture's file, as a texture belongs to the canvas's GPU context.
 */
export function paintedImage(
  r: SkiaRenderer,
  node: SceneNode,
  graph: SceneGraph,
  fill: Fill
): PaintedImage | null {
  if (!r.images.onScreen) return null
  return shown.get(graph)?.imageFor(r, node, graph, fill) ?? null
}
