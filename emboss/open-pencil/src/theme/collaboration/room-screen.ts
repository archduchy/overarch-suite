/**
 * The room tab's screen while its document is on the way, centred like the app's other empty
 * states (`AppPlaceholder`) over the whole tab.
 */
export const roomScreenTheme = {
  slots: {
    root: 'absolute inset-0 z-20 flex overflow-y-auto bg-canvas',
    title: 'text-sm font-semibold',
    description: 'mt-1.5 text-balance',
    spinner: 'size-5 animate-spin motion-reduce:animate-none'
  }
} as const

/** A note across the top of the canvas, such as while a board's host is out of reach. */
export const roomNoticeTheme = {
  slots: {
    root: 'absolute top-8 left-1/2 z-20 flex w-max max-w-[calc(100%-2rem)] max-md:top-24 -translate-x-1/2 items-center gap-3 rounded-lg border border-border bg-panel px-3 py-2 shadow-sm',
    icon: 'size-4 shrink-0 text-muted',
    spinner: 'size-4 shrink-0 animate-spin text-muted motion-reduce:animate-none',
    content: 'flex min-w-0 flex-col',
    title: 'text-xs font-medium text-surface',
    description: 'text-2xs text-muted'
  }
} as const
