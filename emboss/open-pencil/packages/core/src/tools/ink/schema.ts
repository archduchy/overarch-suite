import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'
import { parseColor } from '@open-pencil/scene-graph/color'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { getNodeEditCapability, ReadOnlyLibraryDefinitionError } from '#core/editor/capabilities'
import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import { insertionRefusal } from '#core/tools/create/parent'
import { layoutPosition, NodeNotFoundError, toolNumber, ToolRefusedError } from '#core/tools/schema'

/** The most places one call draws through. */
export const MOST_POINTS = 2000

export function share(description: string, most = 1) {
  return toolNumber(
    v.pipe(
      v.number(),
      v.minValue(0),
      v.maxValue(most),
      v.description(`${description} (0 to ${most})`)
    )
  )
}

export const degrees = (description: string) =>
  toolNumber(v.pipe(v.number(), v.minValue(-360), v.maxValue(360), v.description(description)))

export const colorInput = (description: string) => v.pipe(v.string(), v.description(description))

export const placeSchema = v.strictObject({ x: layoutPosition('X'), y: layoutPosition('Y') })

export const seedSchema = v.optional(
  toolNumber(
    v.pipe(
      v.number(),
      v.integer(),
      v.minValue(0),
      v.maxValue(0x7fffffff),
      v.description('Another number draws it another way; the same one always the same')
    )
  ),
  1
)

export const drawingInputs = {
  name: v.optional(v.pipe(v.string(), v.maxLength(200))),
  parent_id: v.optional(
    v.pipe(
      v.string(),
      v.description(
        'What holds it, by default the page; coordinates are those of the frame or page round it, also in a group'
      )
    )
  )
}

export const layerIdsSchema = v.pipe(v.array(v.string()), v.minLength(1), v.maxLength(200))

/** The parent a new drawing goes in, or a refusal. */
export function drawingParent(figma: FigmaAPI, parentId: string | undefined, tool: string): string {
  const id = parentId ?? figma.currentPageId
  const refused = insertionRefusal(graphOf(figma), id, tool)
  if (refused) throw new ToolRefusedError(refused)
  return id
}

/** The layer `id`, when its document may change it. */
export function changeableLayer(figma: FigmaAPI, id: string): SceneNode {
  const graph = graphOf(figma)
  const node = graph.getNode(id)
  if (!node) throw new NodeNotFoundError(id)
  if (node.type === 'CANVAS') throw new ToolRefusedError(`"${node.name}" is a page, not a layer`)
  const capability = getNodeEditCapability(graph, id)
  if (!capability.editable)
    throw new ToolRefusedError(
      new ReadOnlyLibraryDefinitionError(capability.libraryId, capability.assetKey).message
    )
  return node
}

export const drawingColor = (figma: FigmaAPI, color: string): Color =>
  parseColor(color, graphOf(figma).documentColorSpace)
