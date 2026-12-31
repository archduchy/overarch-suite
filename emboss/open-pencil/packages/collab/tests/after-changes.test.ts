import { expect, test } from 'bun:test'

import { NO_CHANGES } from '#collab/applied'
import { bindAfterChanges, type CollabEditor } from '#collab/index'
import * as Y from 'yjs'

import { SceneGraph } from '@open-pencil/scene-graph'

import { pause } from './hosting/boards'

const WORK_MS = 200

/** Works for `ms` as a large document has the app do, with nothing else getting a turn. */
function work(ms: number) {
  const end = performance.now() + ms
  while (performance.now() < end);
}

test('a guest who goes on changing a component gets a small part of the host’s time', async () => {
  const syncs: { from: number; to: number; ids: string[] }[] = []
  const editor: CollabEditor = {
    graph: new SceneGraph(),
    isReadOnly: () => false,
    onEditorEvent: () => () => undefined,
    requestRender: () => undefined,
    refreshVariables: () => undefined,
    layOutPeerChanges: () => undefined,
    syncPeerComponents: (ids) => {
      const from = performance.now()
      work(WORK_MS)
      syncs.push({ from, to: performance.now(), ids: [...ids] })
    },
    refreshDocumentSettings: () => undefined
  }
  const following = bindAfterChanges({ editor, ydoc: new Y.Doc(), keepsRoom: true })
  let moves = 0
  while (syncs.length < 2) {
    // Often enough apart that each is followed by the quiet a sync waits for.
    if (syncs.length === moves) {
      moves++
      following.changeLayers({ ...NO_CHANGES, touched: new Set([`move-${moves}`]) })
    }
    await pause(20)
  }
  following.dispose()

  const [first, second] = syncs
  expect(second.from - first.to).toBeGreaterThanOrEqual(9 * (first.to - first.from) - 5)
  expect(second.ids).toEqual(['move-2'])
})
