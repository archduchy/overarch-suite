import type { HotkeyChord } from '@tanstack/hotkeys'

import type { EditorShortcut } from '@open-pencil/vue/editor/keyboard'

import { openPictureMode } from './painting'
import { TOOL_GROUPS } from './tools'

interface PictureKey {
  id: string
  keys: readonly [HotkeyChord, ...HotkeyChord[]]
}

const TOOL_KEYS = TOOL_GROUPS.flatMap(({ tools, key, nextKey }): PictureKey[] => [
  { id: `tool-${tools[0]}`, keys: [key] },
  ...(nextKey ? [{ id: `next-${tools[0]}`, keys: [nextKey] } satisfies PictureKey] : [])
])

/** What a key of picture mode does; the tools' keys come from their groups. */
export type PictureKeyId = (typeof ACTION_KEYS)[number]['id']

const ACTION_KEYS = [
  { id: 'smaller', keys: ['['] },
  { id: 'larger', keys: [']'] },
  { id: 'softer', keys: ['Shift+['] },
  { id: 'harder', keys: ['Shift+]'] },
  { id: 'opacity', keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'] },
  { id: 'swap-colors', keys: ['X'] },
  { id: 'reset-colors', keys: ['D'] },
  { id: 'select-all', keys: ['Mod+A'] },
  { id: 'deselect', keys: ['Mod+D'] },
  { id: 'invert', keys: ['Mod+Shift+I'] },
  { id: 'transform', keys: ['Mod+T'] },
  { id: 'copy-to-layer', keys: ['Mod+J'] },
  { id: 'fill-front', keys: ['Alt+Backspace'] },
  { id: 'fill-back', keys: ['Mod+Backspace'] },
  { id: 'delete', keys: ['Delete', 'Backspace'] },
  { id: 'apply', keys: ['Enter'] },
  { id: 'leave', keys: ['Escape'] },
  { id: 'actual-size', keys: ['Mod+0', 'Shift+0'] },
  { id: 'whole-picture', keys: ['Shift+1', 'Mod+1', 'Shift+2', 'Mod+2'] },
  // What is under way is no step of the history yet, so going back means letting go of it.
  { id: 'undo-open', keys: ['Mod+Z'] }
] as const satisfies readonly PictureKey[]

/** Every key of picture mode, in the order the shortcut list shows them. */
export const PICTURE_KEYS: readonly PictureKey[] = [...TOOL_KEYS, ...ACTION_KEYS]

/** The first key of an action, for its tooltip and the shortcut list. */
export const keyOf = (id: PictureKeyId): HotkeyChord =>
  ACTION_KEYS.find((key) => key.id === id)?.keys[0] ?? 'Escape'

const PREFIX = 'picture-mode.'
/** The editor's own keys that go on working while a picture is open. */
const KEPT: ReadonlySet<string> = new Set([
  'edit.undo',
  'edit.redo',
  'zoom-in-unmodified',
  'zoom-out-unmodified'
])

/** The keys of picture mode for the editor's keyboard. Without a picture open they decline. */
export function pictureShortcuts(): EditorShortcut[] {
  return PICTURE_KEYS.map(({ id, keys }) => ({
    id: PREFIX + id,
    keys,
    run: (event) => openPictureMode()?.press?.(id, event) ?? false
  }))
}

/** While a picture is open, every other key of the editor rests. */
export function restsForPicture(_event: KeyboardEvent, shortcut?: { id: string }): boolean {
  if (!openPictureMode()) return false
  return !shortcut || !(shortcut.id.startsWith(PREFIX) || KEPT.has(shortcut.id))
}
