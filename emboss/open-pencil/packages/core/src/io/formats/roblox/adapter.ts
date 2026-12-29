import type { SceneNode } from '@open-pencil/scene-graph'

import { singleExportNode } from '#core/io/targets'
import type { ExportWarning, IOContext, IOFormatAdapter } from '#core/io/types'

import type { RobloxExportOptions, RobloxNoteKind } from './types'

/** What an export's warnings say about each layer; the app has its own words for the dialog. */
const WARNINGS: Readonly<Record<RobloxNoteKind, string>> = {
  'text-as-picture': 'Text whose look Roblox text cannot have is a picture',
  'large-text-as-picture': 'Text larger than Roblox draws text is a picture',
  'no-italic': 'The Roblox font for this text has no slanted letters',
  'blend-as-picture': 'Blending is kept as it looks over what is behind the layer now',
  'picture-shrunk': 'The picture was made smaller to fit the 1024 pixels Roblox keeps',
  'hidden-left-out': 'Hidden layers are left out',
  'look-as-picture': 'The layer and its text are one picture, as Roblox has no such look',
  'in-background':
    'The layer is part of the combined background; a layer with "button" in its name stays apart'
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
    const nodeId = singleExportNode(source.target)
    if (!nodeId) throw new Error('Roblox exports one screen at a time: choose one frame')
    const { convertScreen, robloxArchive } = await import('./screen')
    const screen = await convertScreen(source.graph, nodeId, options, context?.canvasKit)
    const warnings = screen.notes.flatMap(({ kind, layers }) =>
      layers.map(({ id, name }): ExportWarning => ({
        code: 'unsupported-feature',
        feature: kind,
        nodeId: id,
        nodeName: name,
        message: WARNINGS[kind]
      }))
    )
    return {
      format: 'roblox',
      mimeType: 'application/zip',
      extension: 'zip',
      data: robloxArchive(screen, options?.pictureIds),
      ...(warnings.length > 0 && { warnings })
    }
  }
}
