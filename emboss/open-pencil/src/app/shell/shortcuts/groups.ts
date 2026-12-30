import type { HotkeyChord } from '@tanstack/hotkeys'
import { uniq } from 'es-toolkit'
import { computed, type Ref } from 'vue'

import { resolveEditorProfile, type Tool } from '@open-pencil/core'
import {
  editorCommandShortcuts,
  formatShortcutKeys,
  isShortcut,
  useEditorCommands
} from '@open-pencil/vue/editor/commands'
import { useMessages } from '@open-pencil/vue/i18n'
import type { CommandPaletteItem } from '@open-pencil/vue/primitives/CommandPalette'

import { useEditorStore } from '@/app/editor/active-store'
import { COPY_AS_PNG_SHORTCUT } from '@/app/editor/canvas/menu/registry'
import { usePictureShortcutRows } from '@/app/editor/picture-mode/shortcut-rows'
import { useAppMenu } from '@/app/shell/menu/app-menu'
import { COMMAND_PALETTE_SHORTCUTS, SHORTCUTS_DIALOG_SHORTCUT } from '@/app/shell/shortcuts/keys'

export interface ShortcutRow {
  id: string
  label: string
  /** The ways to press it, each as the keys to show. */
  keys: string[][]
}

export interface ShortcutGroup {
  id: string
  label: string
  rows: ShortcutRow[]
}

const chords = (...list: HotkeyChord[]) => list.map((chord) => formatShortcutKeys(chord))

/** Alt as this platform's key cap, for the mouse gestures it changes. */
const altKey = () => formatShortcutKeys('Alt+A').slice(0, 1)

/**
 * Every shortcut there is to show, gathered from the menus, the command registry, and the tool
 * keys, so a key added in any of them is listed without being written twice.
 */
export function useShortcutGroups(toolLabels: Ref<Record<Tool, string>>) {
  const store = useEditorStore()
  const { commands } = useEditorCommands()
  const { commandGroups } = useAppMenu()
  const menu = useMessages('menu')
  const picture = useMessages('painting')
  const pictureRows = usePictureShortcutRows()

  return computed<ShortcutGroup[]>(() => {
    const listed = new Set<string>()
    const menuGroups = commandGroups.value.map((group) => ({
      id: group.id,
      label: group.label ?? '',
      rows: group.items.flatMap((item: CommandPaletteItem) => {
        if (!item.shortcut) return []
        listed.add(item.id)
        return [{ id: item.id, label: item.label, keys: [item.shortcut.keys] }]
      })
    }))

    const toolKeys = Object.entries(resolveEditorProfile(store.state).toolKeys)
    const tools = uniq(toolKeys.map(([, tool]) => tool)).flatMap((tool) => {
      if (!tool) return []
      const keys = toolKeys.flatMap(([key, picked]) =>
        picked === tool && isShortcut(key) ? [formatShortcutKeys(key)] : []
      )
      return keys.length ? [{ id: `tool-${tool}`, label: toolLabels.value[tool], keys }] : []
    })

    // Commands with a key and no menu item, then the keys that are not commands.
    const canvas: ShortcutRow[] = Object.values(commands).flatMap((command) => {
      const shortcuts = editorCommandShortcuts(command.id)
      if (listed.has(command.id) || shortcuts.length === 0) return []
      return [{ id: command.id, label: command.label, keys: chords(...shortcuts) }]
    })
    const t = menu.value
    canvas.push(
      {
        id: 'nudge',
        label: t.shortcutNudge,
        keys: chords('ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown')
      },
      {
        id: 'nudge-big',
        label: t.shortcutNudgeBig,
        keys: chords('Shift+ArrowLeft', 'Shift+ArrowRight', 'Shift+ArrowUp', 'Shift+ArrowDown')
      },
      {
        id: 'resize',
        label: t.shortcutResize,
        keys: chords('Mod+ArrowLeft', 'Mod+ArrowRight', 'Mod+ArrowUp', 'Mod+ArrowDown')
      },
      {
        id: 'resize-big',
        label: t.shortcutResizeBig,
        keys: chords(
          'Mod+Shift+ArrowLeft',
          'Mod+Shift+ArrowRight',
          'Mod+Shift+ArrowUp',
          'Mod+Shift+ArrowDown'
        )
      },
      { id: 'resize-middle', label: t.shortcutResizeMiddle, keys: [altKey()] },
      { id: 'open-all', label: t.shortcutOpenAll, keys: [altKey()] },
      { id: 'rename-next', label: t.shortcutRenameNext, keys: chords('Tab', 'Shift+Tab') },
      { id: 'pan', label: t.shortcutPan, keys: chords('Space') },
      { id: 'draw-move', label: t.shortcutDrawMove, keys: chords('Space') },
      { id: 'context-menu', label: t.shortcutContextMenu, keys: chords('Shift+F10') },
      { id: 'opacity', label: t.shortcutOpacity, keys: chords('1', '0') },
      { id: 'escape', label: t.shortcutCancel, keys: chords('Escape') },
      { id: 'copy-as-png', label: t.copyAsPNG, keys: chords(COPY_AS_PNG_SHORTCUT) },
      { id: 'palette', label: t.shortcutPalette, keys: chords(...COMMAND_PALETTE_SHORTCUTS) },
      { id: 'shortcuts', label: t.keyboardShortcuts, keys: chords(SHORTCUTS_DIALOG_SHORTCUT) }
    )

    return [
      { id: 'tools', label: t.shortcutsTools, rows: tools },
      ...menuGroups,
      { id: 'canvas', label: t.shortcutsCanvas, rows: canvas },
      { id: 'picture-mode', label: picture.value.keys, rows: pictureRows.value }
    ].filter((group) => group.rows.length > 0)
  })
}
