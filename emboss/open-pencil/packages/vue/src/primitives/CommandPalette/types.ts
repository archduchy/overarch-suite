import type { Component } from 'vue'

export interface CommandPaletteShortcut {
  keys: string[]
}

export interface CommandPaletteItem {
  id: string
  label: string
  description?: string
  keywords?: string[]
  icon?: Component
  shortcut?: CommandPaletteShortcut
  /** What choosing it does, in a word or two at the end of its row. */
  hint?: string
  disabled?: boolean
  /** For what can be on or off, whether it is on now. */
  checked?: boolean
  /** Listed only when the search query matches it, not in the unfiltered list. */
  searchOnly?: boolean
  children?: CommandPaletteItem[]
  onSelect?: () => void
}

export interface CommandPaletteGroup {
  id: string
  label?: string
  items: CommandPaletteItem[]
}

export interface CommandPaletteLabels {
  searchPlaceholder: string
  searchLabel: string
  paletteLabel: string
  empty: string
  back: string
}

export interface CommandPaletteUI {
  root?: string
  searchWrapper?: string
  search?: string
  back?: string
  examples?: string
  content?: string
  viewport?: string
  group?: string
  label?: string
  item?: string
  itemIcon?: string
  itemLabel?: string
  itemDescription?: string
  itemHint?: string
  shortcut?: string
  key?: string
  empty?: string
}

/**
 * Arranges what a search shows, best first, given the items the palette's own search matched.
 * Null keeps the palette's own groups. An opened step, such as a page list, is never asked.
 */
export type CommandPaletteRank = (
  query: string,
  matches: CommandPaletteItem[]
) => CommandPaletteGroup[] | null

export interface UseCommandPaletteOptions {
  groups: CommandPaletteGroup[]
  resultLimit?: number
  rank?: CommandPaletteRank
}
