import { describe, expect, test } from 'bun:test'

import {
  detectPlatform,
  matchesKeyboardEvent,
  parseHotkey,
  type HotkeyChord,
  type HotkeyPlatform
} from '@tanstack/hotkeys'

import { asDouble } from '@open-pencil/test-support/doubles'
import {
  EDITOR_COMMAND_METADATA,
  editorCommandShortcuts,
  type EditorCommandId
} from '@open-pencil/vue/editor/commands'

import { COPY_AS_PNG_SHORTCUT } from '@/app/editor/canvas/menu/registry'
import { createEditorStore } from '@/app/editor/session'
import { appShortcuts } from '@/app/shell/keyboard/registry'
import { APP_MENU_SCHEMA } from '@/app/shell/menu/schema'
import type { AppMenuEntry } from '@/app/shell/menu/schema'
import { appMenuItemShortcut } from '@/app/shell/menu/shortcut'
import { COMMAND_PALETTE_SHORTCUTS, SHORTCUTS_DIALOG_SHORTCUT } from '@/app/shell/shortcuts/keys'

import { editorShortcuts, toolShortcuts } from '#vue/editor/keyboard/shortcuts'

const noop = () => undefined

/** Keys the page hears elsewhere than in the shortcut tables. */
const HEARD_ELSEWHERE: HotkeyChord[] = [
  // The clipboard's own events (`keyboard/clipboard.ts`).
  'Mod+C',
  'Mod+X',
  'Mod+V',
  // `CommandPalette.vue` and `ShortcutsDialog.vue`.
  ...COMMAND_PALETTE_SHORTCUTS,
  SHORTCUTS_DIALOG_SHORTCUT
]

const CODES: Partial<Record<string, string>> = {
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '=': 'Equal',
  '-': 'Minus',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  '\\': 'Backslash',
  "'": 'Quote',
  ';': 'Semicolon'
}

/** The event a keyboard sends for `chord`. */
function press(chord: HotkeyChord, platform: HotkeyPlatform): KeyboardEvent {
  const parsed = parseHotkey(chord, platform)
  const key = parsed.key ?? parsed.code.replace(/^Key|^Digit/, '')
  let code = parsed.code ?? CODES[key] ?? key
  if (/^[A-Z]$/i.test(key)) code = `Key${key.toUpperCase()}`
  if (/^\d$/.test(key)) code = `Digit${key}`
  return asDouble<KeyboardEvent>({
    key,
    code,
    ctrlKey: parsed.ctrl,
    shiftKey: parsed.shift,
    altKey: parsed.alt,
    metaKey: parsed.meta,
    getModifierState: () => false
  })
}

function menuChords(entries: readonly AppMenuEntry[], platform: HotkeyPlatform): HotkeyChord[] {
  return entries.flatMap((entry) => {
    if (!('id' in entry) || (entry.target && entry.target !== 'browser')) return []
    const own = appMenuItemShortcut(entry, platform)
    return [...(own ? [own] : []), ...menuChords(entry.sub ?? [], platform)]
  })
}

function bound() {
  const store = createEditorStore()
  const app = appShortcuts({
    store,
    actions: { toggleUI: noop, togglePlay: noop, toggleAI: noop, exportSelectionPNG: noop },
    openFileDialog: noop,
    closeActiveTab: noop,
    createTab: noop,
    openNewFileTab: noop,
    switchAdjacentTab: noop
  })
  const actions = { deleteSelected: noop, escape: noop, enter: () => true, setOpacity: noop }
  const editor = editorShortcuts(
    store,
    noop,
    asDouble<Parameters<typeof editorShortcuts>[2]>(actions)
  )
  return [...app, ...editor, ...toolShortcuts(store, noop)].flatMap((shortcut) =>
    [shortcut.keys].flat()
  )
}

describe('shown shortcuts', () => {
  // The editor binds the keys of the platform it runs on, so that platform's are the ones checked.
  test('each has a handler in the browser', () => {
    const platform = detectPlatform()
    const commands = Object.keys(EDITOR_COMMAND_METADATA) as EditorCommandId[]
    const shown = new Set<HotkeyChord>([
      ...APP_MENU_SCHEMA.flatMap((group) =>
        group.target && group.target !== 'browser' ? [] : menuChords(group.items, platform)
      ),
      ...commands.flatMap((id) => editorCommandShortcuts(id, platform)),
      COPY_AS_PNG_SHORTCUT,
      ...COMMAND_PALETTE_SHORTCUTS,
      SHORTCUTS_DIALOG_SHORTCUT
    ])
    const handled = [...bound(), ...HEARD_ELSEWHERE]
    const dead = [...shown].filter(
      (chord) => !handled.some((key) => matchesKeyboardEvent(press(chord, platform), key, platform))
    )
    expect(dead).toEqual([])
  })

  test('the align keys are bound once each, by the key at its place', () => {
    const handled = bound()
    for (const letter of ['A', 'H', 'D', 'W', 'V', 'S']) {
      // Option types another character on a Mac, so only the key's place is left to go by.
      const event = { ...press(`Alt+[Key${letter}]` as HotkeyChord, detectPlatform()), key: 'å' }
      const matches = handled.filter((key) => matchesKeyboardEvent(event as KeyboardEvent, key))
      expect(matches).toHaveLength(1)
    }
  })
})
