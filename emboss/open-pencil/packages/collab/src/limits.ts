import type * as Y from 'yjs'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import type { DocumentRecords } from './document/sync'
import type { LocalEdit } from './shared-tree/sync'

/**
 * What this peer may not put into the room, taken out of its document before an edit is sent, so
 * the room never holds what the others would have to refuse.
 */
export interface EditLimits {
  /** Takes what is not allowed out of the layers of an edit, and out of the edit itself. */
  tidyEdit(edit: LocalEdit, room: { graph: SceneGraph; ydoc: Y.Doc }): void
  /**
   * Whether a picture of a layer goes along with it. One that the others draw themselves, and would
   * have to refuse, does not.
   */
  bringsPicture(node: SceneNode, name: string, bytes: Uint8Array): boolean
  /**
   * Takes what is not allowed out of the document's variables and collections that differ from
   * what the room holds, as `sent` has it.
   */
  tidyVariables(
    graph: SceneGraph,
    sent: Pick<SceneGraph, 'variables' | 'variableCollections'>
  ): void
  /**
   * What the document may hold outside its layers, given what it holds now and what the room
   * does; null when nothing has to change.
   */
  tidyDocument(now: DocumentRecords, held: DocumentRecords): DocumentRecords | null
}
