import type { EditorShortcut } from '@open-pencil/vue/editor/keyboard'

/** Goes between the tour's card and what its step is about. */
export const TOUR_KEY = 'F6'

/** What the keys do during a tour; each answers whether it had a use for the key. */
interface TourKeyActions {
  switchFocus: () => boolean
  stopOnEscape: () => boolean
}

let actions: TourKeyActions | null = null

/** Called by the tour's own code, which loads when the tour is first taken. */
export function provideTourKeys(provided: TourKeyActions): void {
  actions = provided
}

/** The tour's keys, which do nothing while there is no tour. */
export function tourShortcuts(): EditorShortcut[] {
  return [
    { id: 'tour-focus', keys: TOUR_KEY, run: () => actions?.switchFocus() ?? false, global: true },
    { id: 'tour-stop', keys: 'Escape', run: () => actions?.stopOnEscape() ?? false }
  ]
}
