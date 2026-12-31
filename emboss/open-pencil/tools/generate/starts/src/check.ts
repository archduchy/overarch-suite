import type { SkiaRenderer } from '@open-pencil/core/canvas'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import { populateAllFigPages, readFigFile } from '@open-pencil/core/io/formats/fig'
import { renderNodesToPixels } from '@open-pencil/core/io/formats/raster'
import { createLinter } from '@open-pencil/core/lint'
import { fontManager, prepareGraphFonts } from '@open-pencil/core/text'
import { ALL_TOOLS } from '@open-pencil/core/tools'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { contrastRatio } from '@open-pencil/scene-graph/color'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { FONT } from './kit/type'

/** What the checks found in a start, one line per finding; every list of a good start is empty. */
export interface StartFindings {
  missingFonts: string[]
  lint: string[]
  overlaps: string[]
  withoutAutoLayout: string[]
  loosePaints: string[]
  cutOffTexts: string[]
  lowContrast: string[]
}

const MIN_CONTRAST = 4.5
const MIN_LARGE_CONTRAST = 3
/** The share of a text's background that may be darker or lighter than the rest, as an edge is. */
const STRAY_PIXELS = 0.02
/** Rounding a text's box to pixels may cost it this much. */
const TOLERANCE = 1

/** Opens a written start again with every page and font loaded, as the app does. */
export async function readStart(bytes: Uint8Array, name = 'start.fig'): Promise<SceneGraph> {
  const graph = await readFigFile(new File([new Uint8Array(bytes)], name))
  populateAllFigPages(graph)
  await prepareGraphFonts(
    graph,
    graph.getPages().map((page) => page.id)
  )
  return graph
}

/** Every layer under `rootId` that shows, instances' own included. */
export function shownLayers(graph: SceneGraph, rootId: string): SceneNode[] {
  return graph
    .getChildren(rootId)
    .flatMap((node) => (node.visible ? [node, ...shownLayers(graph, node.id)] : []))
}

function pathOf(graph: SceneGraph, node: SceneNode): string {
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined
  return parent && parent.type !== 'CANVAS' && parent.id !== graph.rootId
    ? `${pathOf(graph, parent)} / ${node.name}`
    : node.name
}

function lintFindings(graph: SceneGraph): string[] {
  const pages = graph.getPages().map((page) => page.id)
  return createLinter({ preset: 'recommended' })
    .lintGraph(graph, pages)
    .messages.map(
      ({ ruleId, nodePath, message }) => `${ruleId}: ${nodePath.join(' / ')}: ${message}`
    )
}

/** What the `analyze_overlaps` tool answers. */
interface OverlapReport {
  overlaps: unknown[]
}

async function overlapFindings(graph: SceneGraph): Promise<string[]> {
  const tool = ALL_TOOLS.find(({ name }) => name === 'analyze_overlaps')
  if (!tool) throw new Error('There is no overlap tool')
  const found: string[] = []
  for (const page of graph.getPages()) {
    const result = (await tool.execute(new FigmaAPI(graph), {
      page_id: page.id,
      detail: 'full'
    })) as OverlapReport
    for (const overlap of result.overlaps) found.push(JSON.stringify(overlap))
  }
  return found
}

function loosePaints(node: SceneNode): string[] {
  const fields = [
    ['fills', node.fills],
    ['strokes', node.strokes]
  ] as const
  return fields.flatMap(([field, paints]) =>
    paints.flatMap((paint, index) =>
      paint.visible && !node.boundVariables[`${field}/${index}/color`] ? [field] : []
    )
  )
}

function holds(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x - TOLERANCE &&
    inner.y >= outer.y - TOLERANCE &&
    inner.x + inner.width <= outer.x + outer.width + TOLERANCE &&
    inner.y + inner.height <= outer.y + outer.height + TOLERANCE
  )
}

/** Texts whose words do not fit their box, or whose box leaves a frame it is in. */
export function cutOffTexts(
  graph: SceneGraph,
  rootId: string,
  renderer: Pick<SkiaRenderer, 'measureTextNode'>
): string[] {
  return shownLayers(graph, rootId).flatMap((node) => {
    if (node.type !== 'TEXT') return []
    const wraps = node.textAutoResize !== 'WIDTH_AND_HEIGHT'
    const needed = renderer.measureTextNode(node, wraps ? node.width : undefined)
    if (!needed) return [`${pathOf(graph, node)}: could not be measured`]
    if (needed.width > node.width + TOLERANCE || needed.height > node.height + TOLERANCE)
      return [`${pathOf(graph, node)}: needs ${needed.width}×${needed.height}`]
    const box = graph.getAbsoluteBounds(node.id)
    let parent = node.parentId ? graph.getNode(node.parentId) : undefined
    while (parent && parent.type !== 'CANVAS') {
      if (!holds(graph.getAbsoluteBounds(parent.id), box))
        return [`${pathOf(graph, node)}: leaves ${parent.name}`]
      parent = parent.parentId ? graph.getNode(parent.parentId) : undefined
    }
    return []
  })
}

/**
 * Texts too close in color to what is drawn behind them. The screen is drawn without its texts, so
 * pictures behind a text count as much as a plain color does.
 */
async function lowContrast(
  graph: SceneGraph,
  screen: SceneNode,
  renderer: SkiaRenderer
): Promise<string[]> {
  const texts = shownLayers(graph, screen.id).filter((node) => node.type === 'TEXT')
  const page = graph.getPages()[0]
  for (const text of texts) graph.updateNode(text.id, { opacity: 0 })
  await renderer.prepareForExport(graph, page.id, [screen.id])
  const image = renderNodesToPixels(renderer.ck, renderer, graph, page.id, [screen.id], {
    scale: 1,
    useAbsoluteBounds: true
  })
  for (const text of texts) graph.updateNode(text.id, { opacity: 1 })
  if (!image) throw new Error(`Could not draw ${screen.name}`)

  const origin = graph.getAbsoluteBounds(screen.id)
  return texts.flatMap((text) => {
    const [paint] = text.fills
    if (paint.type !== 'SOLID') return [`${text.name}: no plain color`]
    const box = graph.getAbsoluteBounds(text.id)
    const ratios: number[] = []
    for (let y = Math.floor(box.y - origin.y); y < box.y - origin.y + box.height; y += 2) {
      for (let x = Math.floor(box.x - origin.x); x < box.x - origin.x + box.width; x += 2) {
        const at = (y * image.width + x) * 4
        const [r, g, b] = image.data.subarray(at, at + 3)
        ratios.push(contrastRatio(paint.color, { r: r / 255, g: g / 255, b: b / 255 }))
      }
    }
    ratios.sort((left, right) => left - right)
    const lowest = ratios[Math.floor(ratios.length * STRAY_PIXELS)]
    const large = text.fontSize >= 24 || (text.fontSize >= 18.66 && text.fontWeight >= 700)
    const needed = large ? MIN_LARGE_CONTRAST : MIN_CONTRAST
    return lowest < needed ? [`${pathOf(graph, text)}: ${lowest.toFixed(2)}:1`] : []
  })
}

/** Checks a start as a person would meet it: read back from its file, every page loaded. */
export async function checkStart(
  graph: SceneGraph,
  renderer: SkiaRenderer
): Promise<StartFindings> {
  const [page, ...others] = graph.getPages()
  const [screen] = graph.getChildren(page.id)
  const layers = [page, ...others].flatMap((canvas) => shownLayers(graph, canvas.id))
  const texts = layers.filter((node) => node.type === 'TEXT')
  return {
    missingFonts: texts
      .filter(
        ({ fontFamily, fontStyle }) =>
          fontFamily !== FONT || fontManager.isFaceMissing(fontFamily, fontStyle ?? 'Regular')
      )
      .map((text) => `${pathOf(graph, text)}: ${text.fontFamily}`),
    lint: lintFindings(graph),
    overlaps: await overlapFindings(graph),
    withoutAutoLayout: layers
      .filter((node) => node.childIds.length > 0 && node.layoutMode === 'NONE')
      .map((node) => pathOf(graph, node)),
    loosePaints: layers.flatMap((node) =>
      loosePaints(node).map((field) => `${pathOf(graph, node)}: ${field}`)
    ),
    cutOffTexts: [page, ...others].flatMap(({ id }) => cutOffTexts(graph, id, renderer)),
    lowContrast: await lowContrast(graph, screen, renderer)
  }
}
