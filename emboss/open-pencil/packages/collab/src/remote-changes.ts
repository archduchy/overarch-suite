// The room's changes reaching this peer's graph and images.
import type * as Y from 'yjs'

import { markImageOfOthers } from '@open-pencil/scene-graph/images'

import { NO_CHANGES, type AppliedChanges } from './applied'
import { senderOf } from './cause'
import type { CollabEditor } from './editor'
import { migrateRoomInstanceLayers } from './instance-layers'
import type { YNodes } from './shared-tree/fields'
import { logCollabSyncError } from './sync-errors'

export type YImages = Y.Map<Uint8Array>

type YjsObserverOptions = {
  editor: CollabEditor
  ydoc: Y.Doc
  ynodes: YNodes
  yimages: YImages
  /** Whether the room names an image by reference, which keeps it when its bytes leave. */
  hasImageRef?: (name: string) => boolean
  getSuppressYjsEvents: () => boolean
  setSuppressGraphSync: (value: boolean) => void
  applyYjsToGraph: (events: Y.YEvent<Y.Map<unknown>>[]) => AppliedChanges
  /** Hears what a change did, before all of it is taken in. */
  onApplied?: (applied: AppliedChanges) => void
}

export function registerYjsObservers({
  editor,
  ydoc,
  ynodes,
  yimages,
  hasImageRef,
  getSuppressYjsEvents,
  setSuppressGraphSync,
  applyYjsToGraph,
  onApplied
}: YjsObserverOptions): () => void {
  function onNodes(events: Y.YEvent<Y.Map<unknown>>[]) {
    if (getSuppressYjsEvents()) return
    editor.graph.causedBy(senderOf(ydoc), () => applyNodes(events))
  }

  function applyNodes(events: Y.YEvent<Y.Map<unknown>>[]) {
    setSuppressGraphSync(true)
    let applied = NO_CHANGES
    try {
      // A collaborator's change is never an edit in progress here, such as an agent's, and it
      // carries what its edit derived, such as the layers instances gained from a component.
      applied = editor.graph.applyPeerChangesDuring(() => applyYjsToGraph(events))
      editor.requestRender()
    } catch (error) {
      logCollabSyncError('Failed to apply remote graph changes', error)
    } finally {
      setSuppressGraphSync(false)
    }
    onApplied?.(applied)
    if (!applied.isLegacy) return
    // The converted layers reach the room, for whoever brought them.
    try {
      editor.graph.drawForAllDuring(() => migrateRoomInstanceLayers(editor.graph))
    } catch (error) {
      logCollabSyncError('Failed to convert layers an older room shared', error)
    }
  }

  function onImages(event: Y.YMapEvent<Uint8Array>) {
    if (getSuppressYjsEvents()) return
    editor.graph.causedBy(senderOf(ydoc), () => applyImages(event))
  }

  function applyImages(event: Y.YMapEvent<Uint8Array>) {
    try {
      for (const [key, change] of event.changes.keys) {
        if (change.action === 'add' || change.action === 'update') {
          const data = yimages.get(key)
          if (!data) continue
          const image = new Uint8Array(data)
          // One this document had already is not theirs, whoever sends it again.
          if (!editor.graph.images.has(key)) markImageOfOthers(image)
          editor.graph.images.set(key, image)
        } else if (!hasImageRef?.(key)) {
          editor.graph.images.delete(key)
        }
      }
      editor.requestRender()
    } catch (error) {
      logCollabSyncError('Failed to apply remote image changes', error)
    }
  }

  ynodes.observeDeep(onNodes)
  yimages.observe(onImages)
  return () => {
    ynodes.unobserveDeep(onNodes)
    yimages.unobserve(onImages)
  }
}
