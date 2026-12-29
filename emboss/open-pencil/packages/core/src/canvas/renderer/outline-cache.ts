import type { SceneNode } from '@open-pencil/scene-graph'

import { KeptGlyphOutlines } from '#core/canvas/text/outlines/kept'
import { changesShaping } from '#core/canvas/text/paragraph/inputs'

import { outlineSubtreeMeasure } from './outline-bounds'
import type { PageKey } from './page-key'
import type { SkiaRenderer } from './skia'
import { RenderedBoundsCache } from './visual-bounds'

/** What a renderer keeps between frames of outline view. */
export interface OutlineCache {
  readonly glyphs: KeptGlyphOutlines
  /** Where each layer and its descendants may draw, in its own axes. */
  readonly bounds: RenderedBoundsCache
  page: PageKey | null
  fontGeneration: number
}

const caches = new WeakMap<SkiaRenderer, OutlineCache>()

/** What `r` keeps for outline view, brought up to the page it is about to draw. */
export function outlineCacheFor(r: SkiaRenderer): OutlineCache {
  let cache = caches.get(r)
  if (!cache) {
    cache = {
      glyphs: new KeptGlyphOutlines(),
      bounds: new RenderedBoundsCache(outlineSubtreeMeasure(r)),
      page: null,
      fontGeneration: r.fontGeneration
    }
    caches.set(r, cache)
  }
  if (cache.fontGeneration !== r.fontGeneration) {
    cache.bounds.clear()
    cache.fontGeneration = r.fontGeneration
  }
  const page = r.pageKey
  if (page && page !== cache.page) {
    if (page.graph !== cache.page?.graph || page.pageId !== cache.page.pageId) cache.glyphs.clear()
    else if (page.sceneVersion !== cache.page.sceneVersion) cache.glyphs.forgetDeleted(page.graph)
    cache.page = page
  }
  return cache
}

/** Forgets what `r` keeps of a layer whose drawing was dropped, as its node picture is. */
export function forgetOutline(
  r: SkiaRenderer,
  nodeId: string,
  changedKeys?: readonly (keyof SceneNode)[]
): void {
  const cache = caches.get(r)
  if (!cache) return
  cache.bounds.forget(nodeId)
  if (!changedKeys || changesShaping(changedKeys)) cache.glyphs.forget(nodeId)
}

/** Forgets every outline `r` keeps, as when a font replaced another. */
export function forgetAllOutlines(r: SkiaRenderer): void {
  const cache = caches.get(r)
  cache?.bounds.clear()
  cache?.glyphs.clear()
}

/** Frees the outlines kept for `r`, once outline view is off or the renderer goes. */
export function releaseOutlineView(r: SkiaRenderer): void {
  const cache = caches.get(r)
  if (!cache) return
  cache.glyphs.clear()
  cache.bounds.dispose()
  caches.delete(r)
}
