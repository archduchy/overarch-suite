import type { SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { pngHeader } from '@open-pencil/test-support/png'

/** A made-up document with pictures in it, and what a test asks about one. */
import type { BackgroundOutcome } from '@/app/editor/picture/background/protocol'
import { pictureOf, type ShownPicture } from '@/app/editor/picture/shown'
import { createEditorStore, type EditorStore } from '@/app/editor/session'
import { toast } from '@/app/shell/ui'

export { createEditorStore, type EditorStore }

/** A PNG no other `tail` gives. */
export function png(tail: number, width = 400, height = 300): Uint8Array<ArrayBuffer> {
  return new Uint8Array([...pngHeader(width, height), tail])
}

export function addPicture(
  store: EditorStore,
  bytes = png(1),
  changes: Partial<SceneNode> = {},
  parentId = store.state.currentPageId
): string {
  return store.graph.createNode('RECTANGLE', parentId, {
    name: 'Photo',
    width: 200,
    height: 150,
    fills: [
      {
        type: 'IMAGE',
        color: { r: 0, g: 0, b: 0, a: 1 },
        opacity: 1,
        visible: true,
        imageHash: store.storeImage(bytes),
        imageScaleMode: 'FILL'
      }
    ],
    ...changes
  }).id
}

export function pictureAt(store: EditorStore, id: string): ShownPicture {
  return expectDefined(pictureOf(expectDefined(store.graph.getNode(id), 'layer')), 'picture')
}

/** What one layer shows, and where. */
export function look(store: EditorStore, id: string) {
  const { x, y, width, height, fills, pluginData } = expectDefined(store.graph.getNode(id), 'layer')
  return structuredClone({ x, y, width, height, fills, pluginData })
}

/** How many undo steps there are, found by undoing them all and making them again. */
export function steps(store: EditorStore): number {
  let count = 0
  while (store.undo.canUndo) {
    store.undoAction()
    count++
  }
  for (let left = count; left > 0; left--) store.redoAction()
  return count
}

export const removed = (
  bytes: Uint8Array<ArrayBuffer>,
  more: Partial<Extract<BackgroundOutcome, { status: 'done' }>> = {}
): BackgroundOutcome => ({
  status: 'done',
  png: bytes,
  parts: null,
  doubt: null,
  removed: 0.5,
  holes: false,
  ...more
})

export const toasts = () => toast.toasts.value.map(({ message }) => message)
