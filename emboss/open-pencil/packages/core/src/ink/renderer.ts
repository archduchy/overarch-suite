import type { SceneNode } from '@open-pencil/scene-graph'

import type { SkiaRenderer } from '#core/canvas'
import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import { headlessRenderer } from '#core/io/formats/raster/headless'
import { prepareGraphFonts } from '#core/text/prepare'

/**
 * The renderer a drawing takes the shapes of `nodes` from, also with no window open, the fonts of
 * their text loaded. Text whose font is not to be had gives no outline.
 */
export async function drawingRenderer(
  figma: FigmaAPI,
  nodes: readonly SceneNode[]
): Promise<SkiaRenderer> {
  const graph = graphOf(figma)
  await graph.waitOutsideEdit(
    prepareGraphFonts(
      graph,
      nodes.map(({ id }) => id)
    )
  )
  if (figma.renderer) return figma.renderer
  const renderer = await headlessRenderer()
  // It keeps paths by layer id, which another document's layers share.
  renderer.nodePaths.clear()
  renderer.invalidateAllPictures()
  return renderer
}
