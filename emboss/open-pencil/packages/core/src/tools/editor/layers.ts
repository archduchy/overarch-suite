import { uniq } from 'es-toolkit/array'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { tryParseColor } from '@open-pencil/scene-graph/color'
import type { Color } from '@open-pencil/scene-graph/primitives'

import type { Editor } from '#core/editor/create'
import { containerTransform } from '#core/figma-api/transform'
import { figmaRotation } from '#core/geometry/figma'
import { NodeNotFoundError } from '#core/tools/schema'

export function layerOf({ graph }: Editor, id: string): SceneNode {
  const node = graph.getNode(id)
  if (!node) throw new NodeNotFoundError(id)
  return node
}

/**
 * Where a layer stands and how far it is turned, as `update_node` takes them: its top left corner
 * in its frame, and counterclockwise degrees; and whether it is mirrored. The layer itself stores both about its center.
 */
export function placeOf(editor: Editor, id: string) {
  const matrix = containerTransform(layerOf(editor, id), editor.graph)
  const mirrored = matrix[0] * matrix[4] - matrix[1] * matrix[3] < 0
  return { x: matrix[2], y: matrix[5], rotation: figmaRotation(matrix), mirrored }
}

/** The named layers, each once; pages are not layers, and moving or wrapping one would break it. */
export function layersOf(editor: Editor, ids: readonly string[]): SceneNode[] {
  return uniq(ids).map((id) => {
    const node = layerOf(editor, id)
    if (node.type === 'CANVAS' || node.id === editor.graph.rootId)
      throw new Error(`${node.name} (${id}) is a page, not a layer`)
    return node
  })
}

/** An argument an action needs, though others of the same tool do without it. */
export function needed<T>(value: T | undefined, name: string, action: string): T {
  if (value === undefined) throw new Error(`"${action}" needs ${name}`)
  return value
}

/** A color as text writes it, refused rather than read as black when it is none. */
export function colorOf(graph: SceneGraph, text: string): Color {
  const color = tryParseColor(text, graph.documentColorSpace)
  if (!color) throw new Error(`"${text}" is not a color; write one such as #1E90FF`)
  return color
}

/** The one entry with this ID, or with this exact name, for things people know by name. */
export function named<T extends { id: string; name: string }>(
  entries: readonly T[],
  ref: string,
  what: string
): T {
  const byId = entries.find((entry) => entry.id === ref)
  if (byId) return byId
  const matches = entries.filter((entry) => entry.name === ref)
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) {
    const ids = matches.map((entry) => entry.id).join(', ')
    throw new Error(`Several ${what} are named "${ref}"; name one by ID: ${ids}`)
  }
  const names = entries.map((entry) => `"${entry.name}"`).join(', ')
  throw new Error(`No ${what} "${ref}"; there are: ${names || 'none'}`)
}
