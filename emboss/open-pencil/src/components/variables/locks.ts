import { computed, type ComputedRef } from 'vue'

import { resolveEditorProfile, type Editor } from '@open-pencil/core'
import { isLibraryCollection, type VariableCollection } from '@open-pencil/scene-graph'

/**
 * Why variables can't change here: the document is read-only, as an earlier version is, or a
 * library owns them, which only that library changes, as in Figma.
 */
export type VariableLock = 'document' | 'library'

/** What the variables panel must not change, in the collection it shows. */
export function useVariableLocks(
  editor: Pick<Editor, 'graph' | 'state'>,
  collection: ComputedRef<VariableCollection | null>
) {
  const documentLock = computed<VariableLock | null>(() =>
    resolveEditorProfile(editor.state).edits ? null : 'document'
  )
  const collectionLock = computed<VariableLock | null>(() => {
    if (documentLock.value) return documentLock.value
    return collection.value && isLibraryCollection(collection.value) ? 'library' : null
  })

  /** A library's own variable is locked; one the file added to its collection isn't. */
  function variableLock(id: string): VariableLock | null {
    if (documentLock.value) return documentLock.value
    const variable = editor.graph.variables.get(id)
    const owner = variable && editor.graph.variableCollections.get(variable.collectionId)
    return variable?.key && owner && isLibraryCollection(owner) ? 'library' : null
  }

  return { collectionLock, variableLock }
}
