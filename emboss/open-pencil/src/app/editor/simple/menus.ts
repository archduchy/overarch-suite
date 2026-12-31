import type { MenuEntry } from '@open-pencil/vue/editor/menu-model'
import type {
  CommandPaletteGroup,
  CommandPaletteItem
} from '@open-pencil/vue/primitives/CommandPalette'

import { visibleMenuEntries } from '@/app/shell/menu/entry'
import type { AppMenuEntry } from '@/app/shell/menu/schema'

/**
 * What the simple editor's menus keep. The search and every shortcut still know the rest, so a
 * command left out here is only one that nobody has to read past.
 */
export const SIMPLE_MENU_IDS: ReadonlySet<string> = new Set([
  // File
  'new',
  'new-board',
  'new-tab',
  'open',
  'join-board',
  'open-recent',
  'place',
  'save',
  'save-as',
  'version-history',
  'export-selection',
  'export-roblox',
  'close',
  'settings',
  // Edit
  'edit.undo',
  'edit.redo',
  'copy',
  'cut',
  'paste',
  'selection.duplicate',
  'selection.delete',
  'selection.rename',
  'find',
  'selection.selectAll',
  // View
  'view.zoom100',
  'view.zoomFit',
  'view.zoomSelection',
  'zoom-in',
  'zoom-out',
  'view-comments',
  'theme',
  'language',
  'toggle-ui',
  'toggle-preview',
  'play-prototype',
  // Object
  'selection.group',
  'selection.ungroup',
  'selection.toggleVisibility',
  'selection.toggleLock',
  'selection.flipHorizontal',
  'selection.flipVertical',
  'selection.bringForward',
  'selection.bringToFront',
  'selection.sendBackward',
  'selection.sendToBack',
  'selection.toggleClip',
  // Text
  'text.bold',
  'text.italic',
  'text.underline',
  'text.strikethrough',
  'text.link',
  'text.spell-check',
  // Arrange
  'arrange.align-left',
  'arrange.align-center',
  'arrange.align-right',
  'arrange.align-top',
  'arrange.align-middle',
  'arrange.align-bottom',
  'selection.distributeHorizontal',
  'selection.distributeVertical'
])

/** What a right-click keeps, by a command's id or, for the clipboard, by its test id. */
export const SIMPLE_CONTEXT_IDS: ReadonlySet<string> = new Set([
  'context-copy',
  'context-cut',
  'context-paste',
  'context-select-layer',
  'context-remove-guide',
  'context-toggle-ui',
  'context-hide-comments',
  'selection.duplicate',
  'selection.delete',
  'selection.bringForward',
  'selection.bringToFront',
  'selection.sendBackward',
  'selection.sendToBack',
  'selection.toggleClip',
  'selection.group',
  'selection.ungroup',
  'selection.detachInstance',
  'selection.toggleVisibility',
  'selection.toggleLock',
  'selection.flipHorizontal',
  'selection.flipVertical'
])

/**
 * A menu's schema without what the simple editor leaves out. `keeps` holds on to an entry it would
 * drop, such as an outline view that is on, which has to be in sight to be turned off.
 */
export function shortMenuItems(
  items: readonly AppMenuEntry[],
  keeps: (id: string) => boolean = () => false
): AppMenuEntry[] {
  return items.filter(
    (entry) => entry.type === 'separator' || SIMPLE_MENU_IDS.has(entry.id) || keeps(entry.id)
  )
}

/** Ends a shortened menu with the way back to everything. */
export function withShowEverything(
  entries: readonly MenuEntry[],
  showEverything: MenuEntry
): MenuEntry[] {
  return visibleMenuEntries([...entries, { separator: true }, showEverything])
}

function inShortContextMenu(entry: MenuEntry): boolean {
  if ('separator' in entry && entry.separator) return true
  return [entry.id, entry.testId].some((id) => id !== undefined && SIMPLE_CONTEXT_IDS.has(id))
}

/** A right-click menu without what the simple editor leaves out; untouched when it all stays. */
export function shortContextMenu(
  entries: readonly MenuEntry[],
  showEverything: MenuEntry
): MenuEntry[] {
  const kept = entries.filter(inShortContextMenu)
  return kept.length === entries.length ? [...entries] : withShowEverything(kept, showEverything)
}

/** The search's command that only ever leads to the full editor, unlike the switch beside it. */
export const SHOW_EVERYTHING_COMMAND_ID = 'editor.show-everything'
const SIMPLE_MODE_COMMAND_ID = 'simple-mode'

/** The search's commands with the one that shows everything, right after the Simple mode switch. */
export function withShowEverythingCommand(
  groups: CommandPaletteGroup[],
  command: Pick<CommandPaletteItem, 'label' | 'onSelect'>
): CommandPaletteGroup[] {
  return groups.map((group) => {
    const at = group.items.findIndex((item) => item.id === SIMPLE_MODE_COMMAND_ID)
    if (at === -1) return group
    const shown: CommandPaletteItem = {
      ...command,
      id: SHOW_EVERYTHING_COMMAND_ID,
      icon: group.items[at]?.icon,
      keywords: ['full editor', 'advanced', 'all controls']
    }
    return { ...group, items: group.items.toSpliced(at + 1, 0, shown) }
  })
}
