/** How much of the editor shows: `simple` keeps the everyday controls, `full` shows everything. */
export const EDITOR_MODES = ['simple', 'full'] as const
export type EditorMode = (typeof EDITOR_MODES)[number]

/** Whether the guided tour is still offered, was turned down, or was finished. */
export const TOUR_STATES = ['pending', 'dismissed', 'done'] as const
export type TourState = (typeof TOUR_STATES)[number]
