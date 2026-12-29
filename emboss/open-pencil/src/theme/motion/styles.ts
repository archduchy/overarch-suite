export const motionStyles = {
  overlay:
    'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-180 data-[state=open]:ease-out data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-120 data-[state=closed]:ease-in motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none',
  /**
   * Menus, lists, and dialogs of the chrome grow out of what was pressed and go back into it
   * (`src/app/shell/grow`), and the veil behind a dialog fades. Both leave the page at once.
   */
  grow: 'chrome-grow',
  veil: 'chrome-fade',
  popup: 'animate-in fade-in zoom-in-95 motion-reduce:animate-none',
  /**
   * Popovers, menus, selects, and pickers grow in from the side they open on and close at once:
   * a fading-out modal menu would still block the canvas and shortcuts until it unmounts.
   */
  floating:
    'animate-in fade-in-0 zoom-in-95 duration-150 ease-out data-[side=bottom]:slide-in-from-top-1 data-[side=top]:slide-in-from-bottom-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 motion-reduce:animate-none',
  /** Controls a hover or focus reveals fade in and out; the trigger sets the end state. */
  reveal: 'transition-opacity duration-150 ease-out motion-reduce:transition-none',
  /** A chrome button gives a little under the press. */
  press:
    'transition-[background-color,color,scale] duration-150 active:not-disabled:scale-96 motion-reduce:transition-none motion-reduce:active:scale-100',
  /** The pill behind the chosen one of a row of buttons, on its way to the next. */
  glide:
    'transition-[translate,width] duration-440 ease-(--chrome-ease) motion-reduce:transition-none',
  turn: 'transition-[rotate] duration-440 ease-(--chrome-ease) motion-reduce:transition-none',
  /** A sentence about waiting, for those who really wait. */
  late: 'chrome-late',
  spinner: 'animate-spin motion-reduce:animate-none',
  pulse: 'animate-pulse motion-reduce:animate-none'
} as const

/**
 * A detail view sliding in over its list and back out the way it came. The view's background
 * covers the list at once and only its content moves, so the two never show through each other;
 * `duration` tells Vue how long that is, since the view itself has no transition to time.
 */
export const drillInTransition = {
  duration: { enter: 150, leave: 100 },
  enterActiveClass:
    '*:transition-[opacity,translate] *:duration-150 *:ease-out motion-reduce:*:transition-none',
  enterFromClass: '*:translate-x-3 rtl:*:-translate-x-3 *:opacity-0 motion-reduce:*:translate-x-0',
  leaveActiveClass:
    '*:transition-[opacity,translate] *:duration-100 *:ease-in motion-reduce:*:transition-none',
  leaveToClass: '*:translate-x-3 rtl:*:-translate-x-3 *:opacity-0 motion-reduce:*:translate-x-0'
} as const

/** One view replacing another in place, such as an inspector switching to another item. */
export const swapTransition = {
  enterActiveClass: 'transition-opacity duration-150 ease-out motion-reduce:transition-none',
  enterFromClass: 'opacity-0',
  leaveActiveClass: 'transition-opacity duration-75 ease-in motion-reduce:transition-none',
  leaveToClass: 'opacity-0'
} as const

export const feedbackTransition = {
  enterActiveClass: 'animate-in fade-in duration-150 motion-reduce:animate-none',
  leaveActiveClass: 'animate-out fade-out duration-150 motion-reduce:animate-none'
} as const
