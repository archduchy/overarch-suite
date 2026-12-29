import * as v from 'valibot'

import { isRecord } from '@open-pencil/std/records'

import { EDITOR_MODES, type EditorMode } from './mode'

const storedPreferencesSchema = v.pipe(v.string(), v.parseJson())
const editorModeSchema = v.picklist(EDITOR_MODES)

/**
 * Settles which editor mode this browser profile starts in, from the preferences as they are
 * stored, and must run before the preferences are opened: opening them writes the defaults, after
 * which a new person looks like one who has been here before.
 *
 * - Nothing stored: a new person, who starts in the simple editor. Opening the preferences writes
 *   that answer at once, also in the editor that runs without a window.
 * - Stored without a mode: a person from before there were modes, who keeps the full editor. The
 *   answer is added to what is stored, and every other field stays as it is.
 * - Stored with a mode: the person's choice.
 *
 * Without a storage, as in a script or a test, nobody is new and everything shows.
 */
export function settleEditorMode(storage: Storage | undefined, key: string): EditorMode {
  if (!storage) return 'full'
  const text = storage.getItem(key)
  if (text === null) return 'simple'
  const parsed = v.safeParse(storedPreferencesSchema, text)
  // Preferences that cannot be read are still a sign of someone who was here before.
  if (!parsed.success || !isRecord(parsed.output)) return 'full'
  const preferences = parsed.output
  const editor = isRecord(preferences.editor) ? preferences.editor : {}
  const mode = v.safeParse(editorModeSchema, editor.mode)
  if (mode.success) return mode.output
  try {
    storage.setItem(key, JSON.stringify({ ...preferences, editor: { ...editor, mode: 'full' } }))
  } catch (error) {
    // A full storage only costs the note: preferences without a mode are read as `full` anyway.
    console.warn('Could not store the editor mode', error)
  }
  return 'full'
}
