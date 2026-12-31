import type { RoomEditor } from '#collab/room/session'

import { SceneGraph } from '@open-pencil/scene-graph'

/** An editor of its own graph that only shows what the room sends, as an embed's is. */
export function createRoomViewer(
  graph = new SceneGraph()
): RoomEditor & { graph: SceneGraph; name: string } {
  const editor = {
    graph,
    name: 'Untitled',
    isReadOnly: () => true,
    onEditorEvent: () => () => undefined,
    requestRender: () => undefined,
    refreshVariables: () => undefined,
    layOutPeerChanges: () => undefined,
    syncPeerComponents: () => undefined,
    refreshDocumentSettings: () => undefined,
    adoptChanges: (apply: () => void) => apply(),
    get currentPageId() {
      return editor.graph.getPages()[0]?.id ?? editor.graph.rootId
    },
    switchPage: async () => undefined,
    get documentName() {
      return editor.name
    },
    setDocumentName(name: string) {
      editor.name = name
    },
    onDocumentRenamed: () => () => undefined
  }
  return editor
}
