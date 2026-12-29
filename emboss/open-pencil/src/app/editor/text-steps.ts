import { mapValues } from 'es-toolkit/object'

import { createTextSteppingActions } from '@open-pencil/vue/canvas/text-edit'
import type { TextStep } from '@open-pencil/vue/editor/commands'

import type { EditorStore } from '@/app/editor/active-store'

/** The Text → Adjust item of each step, which carries its keys. */
export const TEXT_STEP_MENU_IDS = {
  increaseFontSize: 'text.increase-size',
  decreaseFontSize: 'text.decrease-size',
  increaseFontWeight: 'text.increase-weight',
  decreaseFontWeight: 'text.decrease-weight',
  increaseLineHeight: 'text.increase-line-height',
  decreaseLineHeight: 'text.decrease-line-height',
  increaseLetterSpacing: 'text.increase-letter-spacing',
  decreaseLetterSpacing: 'text.decrease-letter-spacing'
} as const satisfies Record<TextStep, string>

/** Each step over every selected text, or over the characters selected in the one being edited. */
export function createSelectedTextSteps(store: EditorStore): Record<TextStep, () => void> {
  return mapValues(
    createTextSteppingActions(store),
    (step) => () => step(...store.selectedNodes.value.filter((node) => node.type === 'TEXT'))
  )
}
