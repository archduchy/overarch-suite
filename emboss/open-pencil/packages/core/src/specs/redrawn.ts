import type { ElementNode } from 'comark/core'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { MAX_SPEC_SOURCE_LENGTH, type SpecDrawing } from '@open-pencil/scene-graph/specs'

import { proseFields } from './blocks'
import { specTokenSegments, TokensTooLongError } from './tokens/inline'

/** The most characters the tokens of a block come to where it is drawn again by itself. */
const MOST_TOKEN_CHARACTERS = 4 * MAX_SPEC_SOURCE_LENGTH

/** What a prose block's Markdown draws now, or null where its tokens come to too much for that. */
export function redrawnFields(
  graph: SceneGraph,
  layer: SceneNode,
  node: ElementNode
): ReturnType<typeof proseFields> | null {
  const specId = layer.parentId ?? layer.id
  try {
    return proseFields(node, specTokenSegments(graph, specId, MOST_TOKEN_CHARACTERS))
  } catch (error) {
    if (error instanceof TokensTooLongError) return null
    throw error
  }
}

/** What a text takes, as far as a spec drawn again by itself is held to it. */
export const sizeOfText = (text: string, runs: readonly unknown[] = []): SpecDrawing => ({
  characters: text.length,
  runs: runs.length
})
