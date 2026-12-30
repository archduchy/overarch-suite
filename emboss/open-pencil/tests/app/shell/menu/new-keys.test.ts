import { describe, expect, test } from 'bun:test'

import { parseHotkey, type HotkeyChord, type HotkeyPlatform } from '@tanstack/hotkeys'

import { BOARD_TOOL_SHORTCUTS, TOOL_SHORTCUTS, VECTOR_EDIT_TOOL_SHORTCUTS } from '@open-pencil/core'
import {
  editorCommandShortcuts,
  TEXT_STEP_SHORTCUTS,
  type EditorCommandId
} from '@open-pencil/vue/editor/commands'

import { APP_MENU_APP_ITEMS, APP_MENU_SCHEMA } from '@/app/shell/menu/schema'
import type { AppMenuEntry } from '@/app/shell/menu/schema'
import { appMenuItemShortcut } from '@/app/shell/menu/shortcut'

import { EDITOR_COMMAND_METADATA } from '#vue/editor/commands/registry'

/** Every place a key is bound, as `[keys, what it does]`. */
function bindings(platform: HotkeyPlatform) {
  const bound: [HotkeyChord, string][] = []
  const walk = (entries: readonly AppMenuEntry[]) => {
    for (const entry of entries) {
      if ('type' in entry && entry.type === 'separator') continue
      const item = entry as Exclude<AppMenuEntry, { type: 'separator' }>
      const keys = appMenuItemShortcut(item, platform)
      if (keys) bound.push([keys, item.command ?? item.id])
      if (item.sub) walk(item.sub)
    }
  }
  for (const group of APP_MENU_SCHEMA) walk(group.items)
  walk(APP_MENU_APP_ITEMS)
  for (const id of Object.keys(EDITOR_COMMAND_METADATA) as EditorCommandId[]) {
    for (const keys of editorCommandShortcuts(id, platform)) bound.push([keys, id])
  }
  for (const [map, shortcuts] of Object.entries({
    tool: TOOL_SHORTCUTS,
    'board tool': BOARD_TOOL_SHORTCUTS,
    'path tool': VECTOR_EDIT_TOOL_SHORTCUTS
  })) {
    for (const [keys, tool] of Object.entries(shortcuts)) {
      bound.push([keys as HotkeyChord, `${map} ${tool}`])
    }
  }
  for (const [step, keys] of Object.entries(TEXT_STEP_SHORTCUTS)) bound.push([keys, step])
  return bound
}

function same(a: HotkeyChord, b: HotkeyChord, platform: HotkeyPlatform) {
  const read = (chord: HotkeyChord) => {
    const { key, ctrl, alt, shift, meta } = parseHotkey(chord, platform)
    return JSON.stringify([key?.toLowerCase() ?? null, ctrl, alt, shift, meta])
  }
  return read(a) === read(b)
}

const NEW_KEYS: [HotkeyChord, string[]][] = [
  ['Mod+Alt+L', ['text.align-left']],
  ['Mod+Alt+T', ['text.align-center']],
  ['Mod+Alt+R', ['text.align-right']],
  ['Mod+Alt+J', ['text.align-justified']],
  ['Shift+X', ['selection.swapPaint']],
  ['Shift+L', ['tool ARROW']],
  ['Shift+F10', []]
]

describe('the new keys', () => {
  for (const platform of ['windows', 'mac', 'linux'] as const) {
    test.each(NEW_KEYS)(`%s does one thing on ${platform}`, (keys, owners) => {
      const found = bindings(platform)
        .filter(([other]) => same(other, keys, platform))
        .map(([, owner]) => owner)
      expect([...new Set(found)]).toEqual(owners)
    })
  }
})
