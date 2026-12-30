import * as Y from 'yjs'

import type { SceneNode } from '@open-pencil/scene-graph'
import { prepareImages } from '@open-pencil/scene-graph/images'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'
import { sleep } from '@open-pencil/std/timing'

import type { CollabEditor } from '../editor'
import { createYjsGraphSync } from '../graph-sync'
import { withRoomNames } from '../node/painted'
import type { YNodes } from '../shared-tree/fields'
import { logCollabSyncError } from '../sync-errors'

/** How long the layers of a draft are written before the editor gets its turn. */
const DRAFT_SLICE_MS = 12

/** A room's document made ahead of its room, which sharing an editor's document then completes. */
export interface RoomDraft {
  readonly ydoc: Y.Doc
  /** Whether it was made from the document the editor shows now. */
  isCurrent(): boolean
  /**
   * Ends following the editor and takes the layers that changed out of the draft; returns those
   * left. Runs as part of the sharing: the editor would take the layers out of its document too.
   */
  finish: () => ReadonlySet<string>
}

/**
 * Writes an editor's layers into a new document a few at a time, so the editor goes on answering
 * while a large one is made ready to share. Layers that change meanwhile are left to the sharing.
 */
export async function draftRoom(editor: CollabEditor): Promise<RoomDraft> {
  const { graph } = editor
  try {
    // Made a piece at a time; reading one later would hold the editor up until it is.
    await prepareImages(graph.images)
  } catch (error) {
    logCollabSyncError('A painted picture could not be read', error)
  }
  let isMade = false
  const ydoc = new Y.Doc()
  const ynodes: YNodes = ydoc.getMap('nodes')
  const yimages = ydoc.getMap<Uint8Array>('images')
  const sync = createYjsGraphSync({
    getEditor: () => editor,
    getYdoc: () => (isMade ? null : ydoc),
    getYnodes: () => ynodes,
    getYimages: () => yimages,
    setSuppressYjsEvents: () => undefined
  })
  const written = new Set<string>()
  const forget = ({ id }: { id: string }) => {
    written.delete(id)
  }
  const stop = graph.observeNodeChanges({ before: forget, created: forget, previewed: forget })
  const isCurrent = () => editor.graph === graph

  const ids = Array.from(graph.getAllNodes(), ({ id }) => id)
  /** Goes through the layers a slice at a time; each is written by the time the next is asked for. */
  async function write(what: 'layers' | 'places', onWritten?: (node: SceneNode) => void) {
    let done = 0
    function* nextLayers() {
      const until = performance.now() + DRAFT_SLICE_MS
      while (done < ids.length && performance.now() < until) {
        const node = graph.getNode(ids[done++])
        if (!node) continue
        yield node
        onWritten?.(node)
      }
    }
    while (done < ids.length && isCurrent()) {
      sync.syncNodesAhead(nextLayers(), what)
      await sleep(0)
    }
  }
  try {
    await write('layers', (node) => {
      // A picture still on its way is looked for again once the document is shared.
      const named = withRoomNames(graph, node).node
      if (layerMediaHashes(named).every((hash) => yimages.has(hash))) written.add(node.id)
    })
    await write('places')
  } catch (error) {
    stop()
    throw error
  }
  isMade = true

  return {
    ydoc,
    isCurrent,
    finish: () => {
      stop()
      ydoc.transact(() => {
        for (const id of Array.from(ynodes.keys())) if (!written.has(id)) ynodes.delete(id)
      })
      return written
    }
  }
}
