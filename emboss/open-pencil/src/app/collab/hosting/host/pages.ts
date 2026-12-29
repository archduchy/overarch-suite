import { draftRoom, type RoomDraft } from '@open-pencil/collab'
import { createEditor, type Editor } from '@open-pencil/core'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { sleep } from '@open-pencil/std/timing'

import { collabEditor } from '@/app/collab/editor'
import type { EditorStore } from '@/app/editor/active-store'
import { loadFont } from '@/app/editor/fonts'
import { getTabForStore } from '@/app/tabs'

type PageLoader = Pick<Editor, 'graph' | 'isPagePending' | 'loadPageNodes'>

async function loadPages(editor: PageLoader, isOpen: () => boolean): Promise<void> {
  while (isOpen()) {
    const { graph } = editor
    const page = graph.getPages(true).find(({ id }) => editor.isPagePending(id))
    if (!page) return
    await sleep(0)
    await editor.loadPageNodes(page.id)
    // Another document may be in the tab by now, whose pages are other ones.
    if (editor.graph === graph && graph.getNode(page.id) && editor.isPagePending(page.id))
      throw new Error(`The page ${page.name} could not be loaded`)
  }
}

/**
 * Makes a tab's document ready to share, a little at a time so the window is drawn in between. Its
 * pages that are in its file only are loaded before others may draw on them: the host's document,
 * and so its file, would hold nothing they add to such a page.
 */
export async function draftDocument(store: EditorStore): Promise<RoomDraft> {
  const isOpen = () => getTabForStore(store) !== undefined
  await loadPages(store, isOpen)
  const draft = await draftRoom(collabEditor(store))
  if (draft.isCurrent() || !isOpen()) return draft
  // Another document came into the tab meanwhile, such as one of its versions.
  draft.finish()
  return draftDocument(store)
}

/** Loads the pages a document still has in its file only, for one that no tab shows yet. */
export async function loadUnopenedPages(graph: SceneGraph): Promise<void> {
  const editor = createEditor({ graph, loadFont, skipInitialGraphSetup: true })
  try {
    await loadPages(editor, () => true)
  } finally {
    editor.dispose()
  }
}
