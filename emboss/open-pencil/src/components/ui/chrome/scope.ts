import { inject, provide, type InjectionKey } from 'vue'

/** The attribute that puts an element, and what is in it, in the look of everything but the editor. */
export interface ChromeAttrs {
  'data-chrome'?: ''
}

const CHROME: InjectionKey<true> = Symbol('open-pencil-chrome')
const inside: ChromeAttrs = { 'data-chrome': '' }
const outside: ChromeAttrs = {}

/**
 * Makes the calling component a chrome surface, such as Home or a dialog: bind what this returns
 * to its element. What opens from inside it follows with `useChrome`.
 */
export function provideChrome(): ChromeAttrs {
  provide(CHROME, true)
  return inside
}

/**
 * The attributes for a list or popover, which the page draws outside what opened it: those of a
 * chrome surface when it opened from one, and none in the editor's panels, which keep their own
 * look. Menus are always chrome (`ui/menu/menu.ts`).
 */
export function useChrome(): ChromeAttrs {
  return inject(CHROME, false) ? inside : outside
}
