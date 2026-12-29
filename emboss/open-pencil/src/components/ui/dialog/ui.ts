import { tv, type VariantProps } from 'tailwind-variants'

import type { ComponentUI } from '@/components/ui/types'
import dialogTheme from '@/theme/dialog/index'

export const dialog = tv(dialogTheme)

export type DialogVariants = VariantProps<typeof dialog>

export type DialogUI = ComponentUI<typeof dialogTheme>

/**
 * Attributes for the dialog's content. Reka points `aria-describedby` at its description's id
 * whether or not there is one, so a dialog without a description takes the attribute off.
 */
export function describedDialog(described: boolean): { 'aria-describedby'?: undefined } {
  return described ? {} : { 'aria-describedby': undefined }
}

export function useDialogUI(ui?: DialogUI, variants?: DialogVariants) {
  const cls = dialog(variants)
  return {
    overlay: cls.overlay({ class: ui?.overlay }),
    content: cls.content({ class: ui?.content }),
    header: cls.header({ class: ui?.header }),
    heading: cls.heading({ class: ui?.heading }),
    title: cls.title({ class: ui?.title }),
    description: cls.description({ class: ui?.description }),
    question: cls.question({ class: ui?.question }),
    close: cls.close({ class: ui?.close }),
    body: cls.body({ class: ui?.body }),
    // Callers may restyle the footer but not move its actions: justify-end comes last, so it
    // wins over any justify class they pass. A separate action goes in the footer's start slot.
    footer: cls.footer({ class: [ui?.footer, 'justify-end'] }),
    footerStart: cls.footerStart({ class: ui?.footerStart }),
    pane: cls.pane({ class: ui?.pane })
  }
}
