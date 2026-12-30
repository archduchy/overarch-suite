import { ownEditorStore, type EditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'

import { selectedPictures } from '../picture/shown'
import { pictureModeMessages, reportFailure } from './run'
import { pictureMode, type PictureMode } from './state'
import { commitTransform } from './transform'

/** The documents whose notices already reach the person. */
const noticed = new WeakSet<EditorStore>()

function tellNotices(store: EditorStore): void {
  if (noticed.has(store)) return
  noticed.add(store)
  store.pictures.onNotice((message) => toast.warning(message))
}

function clear(mode: PictureMode): void {
  mode.session = null
  mode.transform = null
  mode.polygon = null
  mode.abandon = null
  mode.strokeEnd = null
}

/** Keeps `mode` in step with the session until it ends. */
function follow(store: EditorStore, mode: PictureMode): void {
  const { session } = mode
  if (!session) return
  const { nodeId } = session
  const ending = [
    session.subscribe((event) => {
      if (event === 'selection') mode.selectionVersion++
      if (event !== 'closed') return
      for (const end of ending) end()
      // With another picture being opened in its place, the screen stays until that one is there.
      if (mode.session !== session || mode.opening) return
      clear(mode)
      // Nobody asked for this end; with the layer gone, the canvas says why by itself.
      if (store.graph.getNode(nodeId)) toast.warning(pictureModeMessages().ended)
    }),
    // Going back in history puts down what is lifted; the box around it has nothing to hold then.
    store.undo.onBeforeHistory(() => {
      mode.transform = null
      mode.polygon = null
    }),
    // Another layer was picked, so the person is done here.
    store.onEditorEvent('selection:changed', (ids) => {
      if (ids.length > 0 && !ids.includes(nodeId) && !mode.opening) void leavePicture(store)
    }),
    store.onEditorEvent('page:changed', () => void leavePicture(store))
  ]
}

/** Opens a layer's picture for painting, or says why that cannot be. Gives whether it is open. */
export async function openPicture(target: EditorStore, nodeId: string): Promise<boolean> {
  const store = ownEditorStore(target)
  const mode = pictureMode(store)
  if (mode.opening) return false
  if (mode.session?.nodeId === nodeId) return true
  const allowed = store.pictures.canOpen(nodeId)
  if (!allowed.ok) {
    toast.info(allowed.reason)
    return false
  }
  commitTransform(mode)
  if (store.state.editingTextId) store.commitTextEdit()
  tellNotices(store)
  mode.opening = true
  try {
    const session = await store.pictures.open(nodeId)
    clear(mode)
    if (session.closed) return false
    mode.session = session
    mode.selectionVersion++
    if (!store.state.selectedIds.has(nodeId) || store.state.selectedIds.size > 1) {
      store.select([nodeId])
    }
    follow(store, mode)
    return true
  } catch (error) {
    reportFailure(error)
    return false
  } finally {
    mode.opening = false
    if (mode.session?.closed) clear(mode)
  }
}

/** Opens the one selected picture. */
export function openSelectedPicture(target: EditorStore): Promise<boolean> {
  const store = ownEditorStore(target)
  const pictures = selectedPictures(store)
  if (pictures.length === 1) return openPicture(store, pictures[0].node.id)
  toast.info(pictureModeMessages().notPicture)
  return Promise.resolve(false)
}

/** Puts down what is lifted and goes back to the design. What was painted stays. */
export async function leavePicture(target: EditorStore): Promise<void> {
  const mode = pictureMode(target)
  const { session } = mode
  if (!session) return
  commitTransform(mode)
  clear(mode)
  try {
    await session.close()
  } catch (error) {
    reportFailure(error)
  }
}
