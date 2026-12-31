import { fromUint8Array } from 'js-base64'
import * as v from 'valibot'

import type { SceneGraph } from '@open-pencil/scene-graph'

import { graphOf } from '#core/figma-api/graph'
import { PDF_MODES, PDFPlanError, planPDFPages } from '#core/io/formats/pdf/plan'
import type { RasterExportFormat } from '#core/io/formats/raster'
import { exportArea } from '#core/io/formats/raster/area'
import { bleedPNG } from '#core/io/formats/raster/bleed'
import type { ExportWarning } from '#core/io/types'
import { toolNumber, defineTool, nodeNotFound } from '#core/tools/schema'
import { undrawnTextStrokes } from '#core/tools/text-strokes'

const exportInputs = {
  ids: v.optional(
    v.pipe(
      v.array(v.string()),
      v.minLength(1),
      v.description('Node IDs to export. Omit to export all top-level nodes on the current page.')
    )
  ),
  path: v.optional(
    v.pipe(
      v.string(),
      v.description(
        'Write exported data to this path instead of returning it (requires OPENPENCIL_MCP_ROOT)'
      )
    )
  )
}

/** Scale inputs shared by every tool that returns a raster image to a model. */
export const rasterScaleInputs = {
  scale: v.optional(
    toolNumber(
      v.pipe(
        v.number(),
        v.minValue(0.1),
        v.maxValue(4),
        v.description(
          'Export scale multiplier before the maximum-edge limit is applied (default: 1)'
        )
      )
    ),
    1
  ),
  maxEdge: v.optional(
    toolNumber(
      v.pipe(
        v.number(),
        v.minValue(64),
        v.maxValue(4096),
        v.description(
          'Maximum output width or height in pixels. Preserves aspect ratio and never upscales. Defaults to 1280 for bounded model input.'
        )
      )
    ),
    1280
  )
}

/** The requested scale, reduced so the longest edge fits `maxEdge`; 0 for empty content. */
export function boundedRasterScale(
  width: number,
  height: number,
  scale: number,
  maxEdge: number
): number {
  const longestEdge = Math.max(width, height)
  return longestEdge > 0 ? Math.min(scale, maxEdge / longestEdge) : 0
}

/** The longest edges, in pixels, a picture can be asked for. */
export const MAX_EXPORT_EDGE = 4096

/** Kept off the edge asked for, so that a scale a hair too large does not round up to one more pixel. */
const EDGE_SLACK = 1e-3

/** The scale that makes the longest edge of all `ids` draw `size` pixels; null when they draw nothing. */
function scaleToSize(graph: SceneGraph, ids: string[], size: number): number | null {
  const area = exportArea(graph, ids)
  if (!area) return null
  const { minX, minY, maxX, maxY } = area.bounds
  const longest = Math.max(maxX - minX, maxY - minY)
  return longest > 0 ? (size - EDGE_SLACK) / longest : null
}

export const exportSVG = defineTool({
  name: 'export_svg',
  description:
    'Export nodes as SVG markup. Returns the SVG string, and `warnings` naming each effect or paint SVG cannot draw, such as glass or a mesh gradient, and what became of it.',
  execution: { kind: 'async', mutation: 'none' },
  exposure: { webmcp: false },
  input: v.strictObject({ ...exportInputs }),
  execute: async (figma, args) => {
    const { renderNodesToLaidOutSVG } = await import('#core/io/formats/svg/text/layout')
    const pageId = figma.currentPageId
    const ids =
      args.ids && args.ids.length > 0 ? args.ids : figma.currentPage.children.map((node) => node.id)
    const warnings: ExportWarning[] = []
    const svg = await renderNodesToLaidOutSVG(graphOf(figma), pageId, ids, {
      onWarning: (warning) => warnings.push(warning)
    })
    if (!svg) {
      const why = warnings.map(({ message }) => ` ${message}`).join('')
      return { error: `No visible nodes to export.${why}` }
    }
    return { svg, ...(warnings.length > 0 ? { warnings } : {}) }
  }
})

export const exportPDF = defineTool({
  name: 'export_pdf',
  description:
    'Export nodes as a vector PDF document, with selectable text and sharp paths. Returns base64-encoded PDF data and the size of each PDF page. ' +
    'Pages are drawn as the canvas draws them, with the fonts the text uses embedded; blurs, shadows, and shader fills are drawn as images.',
  execution: { kind: 'async', mutation: 'none' },
  exposure: { webmcp: false },
  input: v.strictObject({
    ...exportInputs,
    mode: v.optional(
      v.pipe(
        v.picklist(PDF_MODES),
        v.description(
          'single: one PDF page for all ids. frames: one per id, or per top-level frame of the current page. pages: one per design page'
        )
      ),
      'single'
    ),
    page_ids: v.optional(
      v.pipe(
        v.array(v.string()),
        v.description('mode "pages": the design pages to export, in order (default: all pages)')
      )
    )
  }),
  execute: async (figma, args) => {
    const { exportPDFDocument, readPDFPages } = await import('#core/io/formats/pdf/document')
    try {
      if (args.mode === 'pages') readPDFPages(graphOf(figma), args.page_ids)
      const specs = planPDFPages(graphOf(figma), {
        mode: args.mode,
        ids: args.ids,
        pageIds: args.page_ids,
        currentPageId: figma.currentPageId
      })
      const result = await exportPDFDocument(graphOf(figma), specs, { renderer: figma.renderer })
      if (!result || result.data.length === 0) return { error: 'No visible nodes to export' }
      return {
        mimeType: 'application/pdf',
        base64: fromUint8Array(result.data),
        byteLength: result.data.length,
        pageCount: result.pages.length,
        pages: result.pages.map((page, index) => ({
          page: index + 1,
          ...(page.label ? { name: page.label } : {}),
          width: Math.round(page.width),
          height: Math.round(page.height)
        }))
      }
    } catch (error) {
      if (error instanceof PDFPlanError) return { error: error.message }
      throw error
    }
  }
})

export const exportImage = defineTool({
  name: 'export_image',
  description:
    'Export nodes as a raster image (PNG, JPG, or WEBP). Returns base64-encoded image data. Use to visually verify designs. `notes` names anything the picture leaves out, such as a text outline that cannot be drawn.',
  execution: { kind: 'async', mutation: 'none' },
  exposure: { webmcp: false },
  input: v.strictObject({
    ...exportInputs,
    format: v.optional(
      v.pipe(v.picklist(['PNG', 'JPG', 'WEBP']), v.description('Image format')),
      'PNG'
    ),
    bleed_edges: v.optional(
      v.pipe(
        v.boolean(),
        v.description(
          'PNG only: write colour under the see-through pixels, so a game that draws the picture smaller shows no dark line round it. Looks the same everywhere else (default: false)'
        )
      ),
      false
    ),
    ...rasterScaleInputs,
    size: v.optional(
      toolNumber(
        v.pipe(
          v.number(),
          v.integer(),
          v.minValue(1),
          v.maxValue(MAX_EXPORT_EDGE),
          v.description(
            'Exact length of the longest edge in pixels, such as 128 for an icon, scaling up or down to it, shadows and outer strokes included; scale and maxEdge then do nothing'
          )
        )
      )
    )
  }),
  execute: async (figma, args) => {
    if (!figma.exportImage) {
      return { error: 'Image export is not available in this environment' }
    }
    const ids =
      args.ids && args.ids.length > 0 ? args.ids : figma.currentPage.children.map((node) => node.id)
    const format = args.format.toUpperCase() as RasterExportFormat
    if (args.bleed_edges && format !== 'PNG') {
      return { error: `bleed_edges works with format "PNG" only, not "${format}"` }
    }
    const requestedScale = args.scale
    const maxEdge = args.maxEdge
    const missing = ids.find((id) => !figma.getNodeById(id))
    if (missing) return nodeNotFound(missing)
    const nodes = ids.map((id) => figma.getNodeById(id)).filter((node) => node !== null)
    if (!nodes.some((node) => node.visible)) return { error: 'No visible nodes to export' }
    const bounds = nodes.reduce(
      (result, node) => {
        const box = node.absoluteBoundingBox
        const minX = Math.min(result.minX, box.x)
        const minY = Math.min(result.minY, box.y)
        const maxX = Math.max(result.maxX, box.x + box.width)
        const maxY = Math.max(result.maxY, box.y + box.height)
        return { minX, minY, maxX, maxY }
      },
      {
        minX: Number.POSITIVE_INFINITY,
        minY: Number.POSITIVE_INFINITY,
        maxX: Number.NEGATIVE_INFINITY,
        maxY: Number.NEGATIVE_INFINITY
      }
    )
    const width = bounds.maxX - bounds.minX
    const height = bounds.maxY - bounds.minY
    const boundedScale =
      args.size === undefined
        ? boundedRasterScale(width, height, requestedScale, maxEdge)
        : (scaleToSize(graphOf(figma), ids, args.size) ?? 0)
    if (boundedScale <= 0) return { error: 'No visible nodes to export' }
    const drawn = await figma.exportImage(
      ids,
      args.bleed_edges
        ? { scale: boundedScale, format, colorSpace: 'srgb' }
        : { scale: boundedScale, format }
    )
    if (!drawn || drawn.length === 0) {
      return { error: 'The renderer returned no image for these nodes' }
    }
    const data = args.bleed_edges ? await bleedPNG(drawn) : drawn
    const notes = undrawnTextStrokes(graphOf(figma), figma.renderer, ids)
    const base64 = fromUint8Array(data)
    const mimeMap = { PNG: 'image/png', JPG: 'image/jpeg', WEBP: 'image/webp' } as const
    return {
      mimeType: mimeMap[format],
      base64,
      byteLength: data.length,
      width: Math.ceil(width * boundedScale),
      height: Math.ceil(height * boundedScale),
      scale: boundedScale,
      ...(notes.length > 0 ? { notes } : {})
    }
  }
})
