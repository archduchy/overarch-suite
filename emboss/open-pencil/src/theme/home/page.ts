/** The type and the blocks of the home tab, shared by what it lists: recent files, storage, unsaved work. */
export default {
  slots: {
    /** The one large heading, naming the place Home shows. */
    title:
      'font-(family-name:--chrome-font-display) text-[2.125rem] leading-[1.1] font-bold tracking-[-0.022em]',
    /** The heading of a group above or below that place. */
    label: 'text-3xs font-semibold tracking-[0.04em] text-muted uppercase',
    lead: 'mt-1 text-xs text-muted',
    header: 'mt-1.5 mb-4.5',
    grid: 'grid grid-cols-1 gap-x-4.5 gap-y-6 sm:grid-cols-[repeat(auto-fill,minmax(12.5rem,1fr))]',
    list: 'overflow-hidden chrome-card',
    /** An empty or loading place says so in a sentence, with no box around it. */
    empty: 'px-1 py-6.5 text-sm text-muted'
  }
} as const
