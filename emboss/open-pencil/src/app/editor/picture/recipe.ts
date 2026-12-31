import {
  earlierPictures,
  forgetPictures,
  originalPlace,
  putBackChanges,
  recipeOf,
  recipeState,
  storedRecipeOf,
  withoutOriginal,
  withoutRecipe,
  type LayerRecipe
} from '@open-pencil/scene-graph/pictures'
import { hasPluginData, OPEN_PENCIL_PLUGIN_DATA } from '@open-pencil/scene-graph/plugin-data'
import { messageStores } from '@open-pencil/vue/i18n'

import { boardStanding } from '@/app/collab/hosting/boards'
import { ownEditorStore, type EditorStore } from '@/app/editor/active-store'
import { pictureMode } from '@/app/editor/picture-mode/state'
import { toast } from '@/app/shell/ui'

import { pictureMayChange } from './edits'
import type { ShownPicture } from './shown'

function isPublished({ graph }: EditorStore): boolean {
  const root = graph.getNode(graph.rootId)
  const { publishedLibraryRevision } = OPEN_PENCIL_PLUGIN_DATA
  return root !== undefined && hasPluginData(root.pluginData, publishedLibraryRevision)
}

/** What the picture was made from, while it is what that made. */
export function recipeBehind({ node, hash }: ShownPicture): LayerRecipe | null {
  const recipe = recipeOf(node)
  return recipe?.shown === hash ? recipe : null
}

export const hasMask = (picture: ShownPicture): boolean => recipeBehind(picture)?.mask !== undefined

/** What a person has to know about how the picture was made; null when all is well. */
export function recipeNotice(
  store: EditorStore,
  { node }: ShownPicture
): 'changed-elsewhere' | 'newer' | 'incomplete' | null {
  const state = recipeState(node, store.graph.images)
  return state === 'none' || state === 'fits' ? null : state
}

/** Shows again what the layer's mask and settings make, which another picture took the place of. */
export function putBackPicture(target: EditorStore, picture: ShownPicture): void {
  const store = ownEditorStore(target)
  if (!pictureMayChange(store, [picture])) return
  const { node } = picture
  const changes = putBackChanges(node)
  if (changes) store.updateNodeWithUndo(node.id, changes, 'Put the picture back')
}

/** Keeps the picture that is there now, and lets the mask and settings of the one before go. */
export function keepShownPicture(target: EditorStore, picture: ShownPicture): void {
  const store = ownEditorStore(target)
  if (!pictureMayChange(store, [picture])) return
  const { node } = picture
  store.updateNodeWithUndo(node.id, withoutRecipe(node), 'Keep this picture')
}

export const hasOriginal = ({ node }: ShownPicture): boolean => originalPlace(node) !== 'none'

/**
 * Takes what the picture was made from out of the document; the layer looks as before. The mask
 * and what it hides are part of that, so with one the person is asked first.
 */
export function forgetOriginal(target: EditorStore, picture: ShownPicture): void {
  const store = ownEditorStore(target)
  if (!pictureMayChange(store, [picture])) return
  const { node } = picture
  if (!hasOriginal(picture)) {
    toast.info(messageStores.picture.get().noOriginal)
    return
  }
  const isFlat = storedRecipeOf(node) !== null
  const forget = () => {
    const current = store.graph.getNode(node.id)
    const changes = current && withoutOriginal(current, isFlat)
    if (!current || !changes) return
    const names = earlierPictures(current)
    store.updateNodeWithUndo(node.id, changes, 'Forget the original')
    forgetPictures(store.graph, names)
    // Whoever is on a board, or uses the published library, has the picture already.
    const messages = messageStores.picture.get()
    if (boardStanding(store)) toast.info(messages.forgottenOnBoard)
    else if (isPublished(store)) toast.info(messages.forgottenInLibrary)
  }
  if (isFlat) pictureMode(store).question = { about: 'forget', yes: forget }
  else forget()
}
