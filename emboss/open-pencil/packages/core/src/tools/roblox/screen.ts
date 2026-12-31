import { uniq } from 'es-toolkit/array'
import { toUint8Array } from 'js-base64'
import * as v from 'valibot'

import { SceneGraph } from '@open-pencil/scene-graph'
import { besideContent } from '@open-pencil/scene-graph/coordinate'

import { graphOf } from '#core/figma-api/graph'
import { prepareSlotInsertion } from '#core/figma-api/slots'
import type { ScreenSize } from '#core/io/formats/roblox/read'
import { prepareGraphFonts } from '#core/text/prepare'
import { defineTool, layoutLength, nodeNotFound, positionInputs } from '#core/tools/schema'

/** A Roblox file as a tool gets it: its text, or its bytes as Base64. */
export function robloxSource(data: string): string | Uint8Array {
  return /^\uFEFF?\s*[<[{]/.test(data) ? data : toUint8Array(data)
}

/** The families the text would be drawn without, each once. */
async function missingFonts(graph: SceneGraph, id: string): Promise<string[]> {
  const { issues } = await prepareGraphFonts(graph, [id])
  return uniq(issues.map(({ family }) => family))
}

export const importRobloxScreen = defineTool({
  name: 'import_roblox_screen',
  description:
    'Open a screen of a Roblox game as a design to restyle: a ScreenGui from a model or place file (.rbxmx, .rbxm, .rbxlx, .rbxl), or a list of rectangles as JSON, such as what export_roblox_script with kind read_screen gives from Studio. Every layer keeps which object it is, so export_roblox_changes can write only the changed look back onto the same objects. Positions, sizes, lists, grids, colours, gradients, corners, outlines, and text are laid out as Roblox does; pictures are grey boxes, as only Roblox can load them. not_shown names what the design cannot show.',
  execution: { kind: 'async', mutation: 'document' },
  input: v.strictObject({
    data: v.pipe(
      v.string(),
      v.description(
        'The file: XML or JSON as text, or any file as Base64. JSON is [{name, class, x, y, width, height, color, text, textSize, textColor, radius, transparency, children}], x and y counted from the screen’s corner'
      )
    ),
    screen: v.optional(
      v.pipe(v.string(), v.description('Name or path of the ScreenGui, where the file has several'))
    ),
    width: v.optional(layoutLength('Width of the screen to lay it out on; 1920 by default', 1)),
    height: v.optional(layoutLength('Height of that screen; 1080 by default', 1)),
    top_bar: v.optional(
      layoutLength('Height Roblox keeps for its own bar on that screen; 58 by default')
    ),
    parent_id: v.optional(v.pipe(v.string(), v.description('Parent node ID (default: the page)'))),
    x: v.optional(positionInputs.x),
    y: v.optional(positionInputs.y)
  }),
  execute: async (figma, args) => {
    const graph = graphOf(figma)
    const parentId = args.parent_id ?? figma.currentPage.id
    if (!graph.getNode(parentId)) return nodeNotFound(parentId)
    const size: Partial<ScreenSize> = {
      ...(args.width !== undefined && { width: args.width }),
      ...(args.height !== undefined && { height: args.height }),
      ...(args.top_bar !== undefined && { topBar: args.top_bar })
    }
    const { readRobloxScreen, addReadLayers } = await graph.waitOutsideEdit(
      import('#core/io/formats/roblox/read')
    )
    const read = await graph.waitOutsideEdit(
      readRobloxScreen({ data: robloxSource(args.data), screen: args.screen, size })
    )
    // The fonts load for a draft of the layers, so the document gets them in one step.
    const draft = new SceneGraph()
    const drafted = addReadLayers(draft, draft.getPages()[0].id, read.root, { x: 0, y: 0 })
    const missing = await graph.waitOutsideEdit(missingFonts(draft, drafted.id))
    if (!graph.getNode(parentId)) return nodeNotFound(parentId)
    prepareSlotInsertion(graph, parentId, 'import_roblox_screen')
    const beside = besideContent(graph, parentId)
    const node = addReadLayers(graph, parentId, read.root, {
      x: args.x ?? beside.x,
      y: args.y ?? beside.y
    })
    return {
      id: node.id,
      name: node.name,
      type: node.type,
      layers: read.layers,
      ...(read.notShown.length > 0 && { not_shown: read.notShown }),
      ...(missing.length > 0 && { missing_fonts: missing })
    }
  }
})
