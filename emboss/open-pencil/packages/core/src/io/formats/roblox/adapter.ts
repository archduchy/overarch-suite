import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import { resolveExportNodes, singleExportNode } from '#core/io/targets'
import type { ExportRequest, ExportWarning, IOContext, IOFormatAdapter } from '#core/io/types'

import { ROBLOX_NOTES } from './notes'
import type { RobloxExportOptions } from './types'

/** Containers a page's screen can be, beside which loose layers do not count. */
const SCREENS: ReadonlySet<SceneNode['type']> = new Set(['FRAME', 'COMPONENT', 'INSTANCE'])

const MAX_NAMED_SCREENS = 12

function namedLayers(graph: SceneGraph, ids: readonly string[]): string {
  const names = ids
    .slice(0, MAX_NAMED_SCREENS)
    .map((id) => `"${graph.getNode(id)?.name ?? ''}" (${id})`)
  const more = ids.length - names.length
  return names.join(', ') + (more > 0 ? `, and ${more} more` : '')
}

/** The one layer asked for, or a page's only visible frame when just the page was. */
function screenToExport(request: ExportRequest): string {
  const chosen = singleExportNode(request.target)
  if (chosen) return chosen
  const { graph } = request
  const ids = resolveExportNodes(request)?.nodeIds ?? []
  const screens = ids.filter((id) => {
    const node = graph.getNode(id)
    return node?.visible && SCREENS.has(node.type)
  })
  if (request.target.scope !== 'selection' && screens.length === 1) return screens[0]
  const found =
    screens.length > 0 ? ` of ${namedLayers(graph, screens)}` : '; there is no visible frame here'
  throw new Error(`Roblox exports one screen at a time: choose one frame${found}`)
}

/**
 * A screen for Roblox Studio: a zip with a model file to insert, its pictures as separate PNGs,
 * `screen.json` with every layer's place, and how to bring it all into Studio.
 */
export const robloxFormat: IOFormatAdapter<'roblox'> = {
  id: 'roblox',
  label: 'Roblox screen',
  role: 'derived-export',
  category: 'code',
  extensions: ['zip'],
  mimeTypes: ['application/zip'],
  support: { exportSelection: true, exportNode: true },
  exportsNode: (node: SceneNode) => node.type !== 'CANVAS',
  // Pictures come at twice the design's size, within Roblox's limit.
  exportOptions: { scale: false, quality: false },
  async exportContent(source, options?: RobloxExportOptions, context?: IOContext) {
    const nodeId = screenToExport(source)
    const { convertScreen, robloxArchive, uploadsOf } = await import('./screen')
    const screen = await convertScreen(source.graph, nodeId, options, context?.canvasKit)
    const uploads = uploadsOf(screen, options?.pictureIds)
    const warnings = screen.notes.flatMap(({ kind, layers }) =>
      layers.map(({ id, name }): ExportWarning => ({
        code: 'unsupported-feature',
        feature: kind,
        nodeId: id,
        nodeName: name,
        message: ROBLOX_NOTES[kind]
      }))
    )
    return {
      format: 'roblox',
      mimeType: 'application/zip',
      extension: 'zip',
      data: robloxArchive(screen, options?.pictureIds),
      ...(warnings.length > 0 && { warnings }),
      ...(uploads.length > 0 && { uploads })
    }
  }
}
