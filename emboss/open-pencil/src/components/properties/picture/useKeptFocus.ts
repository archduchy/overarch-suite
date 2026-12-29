import { onBeforeUpdate, onUpdated, type ShallowRef } from 'vue'

/**
 * Keeps the focus with the controls when the button that has it makes way for another, as Remove
 * does for Cancel: `root` takes it, so Tab goes on from there instead of from the page's start. It
 * is not given to the new button, which a second press of Enter would then set off.
 */
export function useKeptFocus(root: Readonly<ShallowRef<HTMLElement | null>>): void {
  let had = false
  onBeforeUpdate(() => {
    had = root.value?.contains(document.activeElement) === true
  })
  onUpdated(() => {
    if (had && root.value?.contains(document.activeElement) === false)
      root.value.focus({ preventScroll: true })
    had = false
  })
}
