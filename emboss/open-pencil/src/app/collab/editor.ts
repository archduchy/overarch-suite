import { watch } from 'vue'

import type { RoomEditor } from '@open-pencil/collab'

import { versionHistoryOf } from '@/app/document/versions/history'
import type { EditorStore } from '@/app/editor/active-store'

/**
 * A tab's editor as its room sees it. With `followFileName` every new name reaches the room, that
 * of the file a hosted document is saved as included, and not only one the person typed.
 */
export function collabEditor(store: EditorStore, followFileName = false): RoomEditor {
  return {
    get graph() {
      return store.graph
    },
    isReadOnly: () => store.state.hostRestrictions.readOnly,
    sendsComments: () => versionHistoryOf(store)?.wasReadOnly === false,
    onEditorEvent: store.onEditorEvent,
    requestRender: () => store.requestRender(),
    refreshVariables: (scope) => store.refreshVariables(scope),
    layOutPeerChanges: (layerIds) => store.layOutPeerChanges(layerIds),
    syncPeerComponents: (layerIds) => store.syncPeerComponents(layerIds),
    refreshDocumentSettings: () => store.refreshDocumentSettings(),
    isPagePending: (pageId) => store.isPagePending(pageId),
    adoptChanges: (apply) => store.adoptChanges(apply),
    get currentPageId() {
      return store.state.currentPageId
    },
    switchPage: (pageId) => store.switchPage(pageId),
    get documentName() {
      return store.state.documentName
    },
    setDocumentName: (name) => {
      store.state.documentName = name
    },
    onDocumentRenamed: (handler) =>
      followFileName
        ? watch(() => store.state.documentName, handler, { flush: 'sync' })
        : store.onDocumentRenamed(handler).off
  }
}
