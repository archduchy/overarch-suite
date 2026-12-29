/** The quiet line on Home that offers the tour. */
export default {
  slots: {
    // One line at every width it shows at, so it takes little from the files below.
    root: 'mb-4 flex items-center gap-x-3 text-sm',
    text: 'min-w-0 truncate text-muted',
    lead: 'me-1 font-semibold text-surface',
    actions: 'flex shrink-0 items-center gap-1'
  }
} as const
