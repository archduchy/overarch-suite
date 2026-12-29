import { createOffscreenRenderer, type SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { renderTree } from '@open-pencil/core/design-jsx'
import { setPageBackgrounds } from '@open-pencil/core/figma-api'
import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { renderNodesToImage } from '@open-pencil/core/io/formats/raster'
import { computeAllLayouts, installTextMeasurer } from '@open-pencil/core/layout'
import { fontManager, prepareGraphFonts } from '@open-pencil/core/text'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { parseColor } from '@open-pencil/scene-graph/color'
import { setDocumentThumbnail } from '@open-pencil/scene-graph/thumbnail'

import { GAME_MENU } from './designs/game-menu'
import { INVENTORY } from './designs/inventory'
import { PHONE } from './designs/phone'
import { POSTER } from './designs/poster'
import { SHOP } from './designs/shop'
import { THUMBNAIL } from './designs/thumbnail'
import type { StartDesign } from './kit/design'
import { createTextStyles, FONT, linkTexts } from './kit/type'

/** Every ready start, in the order Home shows them. */
export const STARTS: readonly StartDesign[] = [PHONE, GAME_MENU, SHOP, INVENTORY, POSTER, THUMBNAIL]

/** The page that keeps the main components, after the one with the screen. */
export const PARTS_PAGE = 'Parts'

const PART_GAP = 48
/** The longest side of a preview: twice the picture on Home's cards, for sharp screens. */
const PREVIEW_SIZE = 480
const PREVIEW_QUALITY = 82

/** Runs `job` with a renderer that measures text, and with the font the starts use. */
export async function withRenderer<T>(job: (renderer: SkiaRenderer) => Promise<T>): Promise<T> {
  const renderer = await createOffscreenRenderer(await getCanvasKit())
  if (!renderer) throw new Error('CanvasKit could not create a surface')
  const stopMeasuring = installTextMeasurer((node, maxWidth) =>
    renderer.measureTextNode(node, maxWidth)
  )
  try {
    await fontManager.loadFont(FONT, 'Regular')
    return await job(renderer)
  } finally {
    stopMeasuring()
    renderer.destroy()
  }
}

/** The screen of a start: the one layer on its first page. */
export function screenOf(graph: SceneGraph): SceneNode {
  const [screen] = graph.getChildren(graph.getPages()[0].id)
  return screen
}

/** Draws `design` as a document of its own. Needs `withRenderer` around it. */
export async function buildStart(design: StartDesign): Promise<SceneGraph> {
  const graph = new SceneGraph()
  const [page] = graph.getPages()
  graph.updateNode(page.id, { name: design.name })
  const parts = graph.addPage(PARTS_PAGE)
  const color = parseColor(design.canvas)
  for (const target of [page, parts]) {
    setPageBackgrounds(graph, target, [{ type: 'SOLID', color, opacity: 1, visible: true }])
  }

  const styles = createTextStyles(graph, design.styles)
  let nextY = 0
  const screen = await design.draw(async (part) => {
    const { id } = await renderTree(graph, part, { parentId: parts.id, x: 0, y: nextY })
    linkTexts(graph, id, styles)
    nextY += Math.ceil(graph.getNode(id)?.height ?? 0) + PART_GAP
    return id
  })
  const { id } = await renderTree(graph, screen, { parentId: page.id, x: 0, y: 0 })
  linkTexts(graph, id, styles)
  setDocumentThumbnail(graph, id)

  await prepareGraphFonts(graph, [page.id, parts.id])
  computeAllLayouts(graph, page.id)
  computeAllLayouts(graph, parts.id)
  return graph
}

/** The document as the `.fig` the app opens. */
export function writeStart(graph: SceneGraph, renderer: SkiaRenderer): Promise<Uint8Array> {
  return exportFigFile(graph, { ck: renderer.ck, renderer })
}

/** A picture of the whole screen: the small one Home shows, or a PNG at full size. */
export async function drawScreen(
  graph: SceneGraph,
  renderer: SkiaRenderer,
  kind: 'preview' | 'full'
): Promise<Uint8Array> {
  const page = graph.getPages()[0]
  const screen = screenOf(graph)
  const scale = kind === 'full' ? 1 : PREVIEW_SIZE / Math.max(screen.width, screen.height)
  await renderer.prepareForExport(graph, page.id, [screen.id])
  const image = renderNodesToImage(renderer.ck, renderer, graph, page.id, [screen.id], {
    scale,
    format: kind === 'full' ? 'PNG' : 'WEBP',
    quality: PREVIEW_QUALITY
  })
  if (!image) throw new Error(`Could not draw ${screen.name}`)
  return image
}
