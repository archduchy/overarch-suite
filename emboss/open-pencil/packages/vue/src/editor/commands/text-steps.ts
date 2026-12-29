import type { HotkeyChord } from '@tanstack/hotkeys'

/** What a text step changes, each with the keys Figma gives it. */
export type TextStep =
  | 'increaseFontSize'
  | 'decreaseFontSize'
  | 'increaseFontWeight'
  | 'decreaseFontWeight'
  | 'increaseLineHeight'
  | 'decreaseLineHeight'
  | 'increaseLetterSpacing'
  | 'decreaseLetterSpacing'

/**
 * The keys that step a text's size, weight, line height, and letter spacing, whether it is
 * selected or its characters are being edited.
 */
export const TEXT_STEP_SHORTCUTS = {
  increaseFontSize: 'Mod+Shift+.',
  decreaseFontSize: 'Mod+Shift+,',
  increaseFontWeight: 'Mod+Alt+.',
  decreaseFontWeight: 'Mod+Alt+,',
  increaseLineHeight: 'Alt+Shift+.',
  decreaseLineHeight: 'Alt+Shift+,',
  increaseLetterSpacing: 'Alt+.',
  decreaseLetterSpacing: 'Alt+,'
} as const satisfies Record<TextStep, HotkeyChord>
