import type { PartName, PictureEvent, PictureSession } from '@open-pencil/core/pixels'

import { ownEditorStore, type EditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'

import { selectedPictures } from '../picture/shown'
import { takeColors } from './colors'
import { applyRefine, cancelRefine } from './refine'
import { attempt, pictureModeMessages, reportFailure } from './run'
import { dropDrawn, pictureMode, type PictureMode } from './state'
import { commitTransform } from './transform'

/** The documents whose notices already reach the person. */
const noticed = new WeakSet<EditorStore>()

function tellNotices(store: EditorStore): void {
  if (noticed.has(store)) return
  noticed.add(store)
  store.pictures.onNotice((message) => toast.warning(message))
}

function clear(mode: PictureMode): void {
  // First, as the lines being drawn are kept for the layer that was open.
  dropDrawn(mode)
  mode.session = null
  mode.busy?.stop()
  mode.transform = null
  mode.abandon = null
  mode.strokeEnd = null
  takeColors(mode)
}

/** What the mask was painted on is gone, as when it was taken off again: the picture goes on. */
function losesMask(store: EditorStore, { nodeId, part }: PictureSession): boolean {
  return part === 'mask' && store.pictures.canOpen(nodeId).ok
}

/** Keeps `mode` in step with the session until it ends. */
function follow(store: EditorStore, mode: PictureMode): void {
  const { session } = mode
  if (!session) return
  const { nodeId } = session
  let { recipe } = session
  const ending = [
    session.subscribe((event: PictureEvent) => {
      if (event === 'selection') {
        mode.selectionVersion++
        if (mode.refine?.of === 'selection') cancelRefine(mode)
      }
      if (event === 'pixels' && session.recipe !== recipe) {
        ;({ recipe } = session)
        mode.recipeVersion++
        if (mode.refine?.of === 'mask') cancelRefine(mode)
      }
      if (event !== 'closed') return
      for (const end of ending) end()
      // With another picture being opened in its place, the screen stays until that one is there.
      if (mode.session !== session || mode.opening) return
      if (losesMask(store, session)) {
        void openPicture(store, nodeId)
        return
      }
      clear(mode)
      // Nobody asked for this end; with the layer gone, the canvas says why by itself.
      if (store.graph.getNode(nodeId)) toast.warning(pictureModeMessages().ended)
    }),
    // Going back in history puts down what is lifted; the box around it has nothing to hold then.
    store.undo.onBeforeHistory(() => {
      mode.transform = null
      mode.polygon = null
      mode.trace = null
    }),
    // What is set for a mask is a step without new pixels.
    store.onEditorEvent('node:updated', (id) => {
      if (id === nodeId) mode.recipeVersion++
    }),
    // Another layer was picked, so the person is done here.
    store.onEditorEvent('selection:changed', (ids) => {
      if (ids.length > 0 && !ids.includes(nodeId) && !mode.opening) void leavePicture(store)
    }),
    store.onEditorEvent('page:changed', () => void leavePicture(store))
  ]
}

/** Asks first when a picture can only be painted on once how it was made is forgotten. */
function askToFlatten(store: EditorStore, mode: PictureMode, nodeId: string) {
  mode.question = {
    about: 'flatten',
    yes: async () => {
      if (await attempt(mode, () => store.pictures.flatten(nodeId)))
        await openPicture(store, nodeId)
    }
  }
}

/**
 * Opens a layer's picture for painting, or its mask, or says why that cannot be. Gives whether it
 * is open.
 */
export async function openPicture(
  target: EditorStore,
  nodeId: string,
  part: PartName = 'source'
): Promise<boolean> {
  const store = ownEditorStore(target)
  const mode = pictureMode(store)
  if (mode.opening) return false
  const { session: open } = mode
  if (open && !open.closed && open.nodeId === nodeId && open.part === part) return true
  const allowed = store.pictures.canOpen(nodeId)
  if (!allowed.ok) {
    if (allowed.flattens) askToFlatten(store, mode, nodeId)
    else toast.info(allowed.reason)
    return false
  }
  commitTransform(mode)
  mode.settle?.()
  if (store.state.editingTextId) store.commitTextEdit()
  tellNotices(store)
  mode.opening = true
  try {
    if (mode.refine) await applyRefine(mode)
    const session = await store.pictures.open(nodeId, part)
    clear(mode)
    if (session.closed) return false
    mode.session = session
    mode.selectionVersion++
    mode.recipeVersion++
    takeColors(mode)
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
  mode.settle?.()
  if (mode.refine) await applyRefine(mode)
  clear(mode)
  try {
    await session.close()
  } catch (error) {
    reportFailure(error)
  }
}
