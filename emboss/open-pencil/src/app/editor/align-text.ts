import type { TextAlignment } from '@open-pencil/vue/editor/commands'

/** The Text menu's alignment items, by the alignment each sets. */
export const TEXT_ALIGN_MENU_IDS = {
  LEFT: 'text.align-left',
  CENTER: 'text.align-center',
  RIGHT: 'text.align-right',
  JUSTIFIED: 'text.align-justified'
} as const satisfies Record<TextAlignment, string>

export const TEXT_ALIGNMENTS = Object.keys(TEXT_ALIGN_MENU_IDS) as TextAlignment[]
