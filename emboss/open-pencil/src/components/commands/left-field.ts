import { afterPaletteCloses } from '@/app/shell/commands/ask/after-close'

/** The role is on the input while a number is typed, and on the field around it otherwise. */
const NUMBER_FIELD = '[role=spinbutton]'
const TYPED_IN = '[data-editing]'

/**
 * The number field the palette was opened from. Its text input goes away as it loses the focus, so
 * there is nothing for the dialog to give the focus back to; the field around the input stays.
 */
export function useLeftField() {
  let left: HTMLElement | null = null

  /** Remembers the field that has the focus, as the palette opens. */
  function remember(): void {
    const number = document.activeElement?.closest<HTMLElement>(NUMBER_FIELD) ?? null
    left = number?.parentElement?.closest<HTMLElement>(TYPED_IN) ?? number
  }

  /** Forgets it, for a palette that closes to do something else. */
  function forget(): void {
    left = null
  }

  /** Goes back to it once the palette is gone, unless something else took the focus. */
  async function goBack(): Promise<void> {
    const field = left
    left = null
    if (!field) return
    await afterPaletteCloses(() => {
      const { activeElement, body } = document
      if (field.isConnected && (!activeElement || activeElement === body)) field.focus()
    })
  }

  return { remember, forget, goBack }
}
