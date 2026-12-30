import { detectPlatform, matchesKeyboardEvent, type HotkeyChord } from '@tanstack/hotkeys'

import type { SceneNode } from '@open-pencil/scene-graph'

export type TextAlignment = SceneNode['textAlignHorizontal']

/** Figma's keys for a text's alignment, whether it is selected or being edited. */
export const TEXT_ALIGN_SHORTCUTS = {
  LEFT: 'Mod+Alt+L',
  CENTER: 'Mod+Alt+T',
  RIGHT: 'Mod+Alt+R',
  JUSTIFIED: 'Mod+Alt+J'
} as const satisfies Record<TextAlignment, HotkeyChord>

const ALIGNMENTS = Object.keys(TEXT_ALIGN_SHORTCUTS) as TextAlignment[]

/**
 * The alignment a key press asks for while characters are typed. On Windows AltGr reads as
 * Ctrl+Alt, so a press that types a sign of its own is left to the text.
 */
export function typingAlignKey(
  e: KeyboardEvent,
  platform = detectPlatform()
): TextAlignment | undefined {
  return ALIGNMENTS.find((alignment) => {
    const chord = TEXT_ALIGN_SHORTCUTS[alignment]
    if (platform === 'mac') return matchesKeyboardEvent(e, chord, platform)
    const letter = chord.slice(-1).toLowerCase()
    return e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey && e.key.toLowerCase() === letter
  })
}
