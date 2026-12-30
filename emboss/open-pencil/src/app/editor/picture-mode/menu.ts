import { resolveEditorProfile } from '@open-pencil/core'
import type { EditorCommandId, useEditorCommands } from '@open-pencil/vue/editor/commands'
import type { messageStores } from '@open-pencil/vue/i18n'

import type { EditorStore } from '@/app/editor/active-store'

import { editsPicture, isPainting } from './painting'
import { pictureMode } from './state'

/** Menu commands that mean the picture's pixels while one is open, by the key that does the same. */
const FOR_PIXELS: Partial<Record<string, string>> = {
  'selection.selectAll': 'select-all',
  'selection.delete': 'delete',
  'edit.undo': 'undo-open'
}
/** They go on to the document when picture mode has nothing of its own for them. */
const FOR_BOTH: ReadonlySet<string> = new Set(['edit.undo', 'edit.redo'])
/** What acts on layers, by the start of its name. */
const ON_LAYERS = ['selection.', 'arrange.', 'text.', 'picture.'] as const

/**
 * Whether a menu command about layers rests, because a picture is open for painting. The ways
 * into picture mode rest as well while layers may not change.
 */
export function restsInPicture(store: EditorStore, id: string): boolean {
  if (!editsPicture(store)) {
    return id.startsWith('picture.') && resolveEditorProfile(store.state).layerEdits !== 'all'
  }
  return !FOR_PIXELS[id] && ON_LAYERS.some((start) => id.startsWith(start))
}

/** Carries out a menu command in the open picture; false when it is for the document. */
export function runInPicture(store: EditorStore, id: EditorCommandId): boolean {
  if (!editsPicture(store)) return false
  if (isPainting() || restsInPicture(store, id)) return true
  const key = FOR_PIXELS[id]
  const done = key && pictureMode(store).press?.(key)
  return Boolean(done) || (key !== undefined && !FOR_BOTH.has(id))
}

type CommandItem = ReturnType<ReturnType<typeof useEditorCommands>['menuItem']>

/** A menu's entry for a command, which means the picture's pixels, or rests, while one is open. */
export function itemInPicture(
  store: EditorStore,
  id: EditorCommandId,
  item: CommandItem
): CommandItem {
  if (!editsPicture(store)) return item
  return {
    ...item,
    disabled: restsInPicture(store, id) || (!FOR_PIXELS[id] && item.disabled),
    action: () => {
      if (!runInPicture(store, id)) item.action?.()
    }
  }
}

type PictureModeMessages = ReturnType<(typeof messageStores)['painting']['get']>

/** What the entries that lead into picture mode are called; null for any other entry. */
export function pictureMenuLabel(id: string, messages: PictureModeMessages): string | null {
  if (id === 'picture.edit') return messages.edit
  if (id === 'picture.new-empty') return messages.newEmpty
  return id === 'picture.turn-into' ? messages.turnInto : null
}
