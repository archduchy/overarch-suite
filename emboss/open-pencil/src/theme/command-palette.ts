export default {
  slots: {
    root: 'flex h-[min(70vh,32rem)] flex-col overflow-hidden',
    searchWrapper: 'flex h-14 shrink-0 items-center px-3',
    search:
      'h-8 flex-1 rounded-none border-0 bg-transparent px-0 text-[0.8125rem] outline-none placeholder:text-muted chrome:bg-transparent chrome:shadow-none',
    back: 'px-2 pt-2 text-xs text-muted',
    examples: 'shrink-0 px-4 pt-2 text-xs text-muted',
    content: 'min-h-0 flex-1 overflow-y-auto px-2 pb-2 pt-1',
    label: 'px-2 py-1 text-3xs font-semibold tracking-[0.04em] text-muted uppercase',
    group: 'mb-2 last:mb-0',
    item: 'mx-0 flex h-8 cursor-pointer items-center gap-2 rounded-(--chrome-radius-row) p-1 text-[0.8125rem] leading-6 text-surface outline-none data-[disabled]:cursor-not-allowed data-[disabled]:text-muted data-[disabled]:opacity-55 data-[highlighted]:bg-hover',
    itemIcon: 'flex size-6 shrink-0 items-center justify-center text-muted',
    itemLabel: 'min-w-0 flex-1 truncate',
    itemDescription: 'min-w-0 truncate text-xs text-muted',
    itemHint: 'shrink-0 rounded-full border border-border px-2 text-2xs leading-5 text-muted',
    shortcut: 'flex shrink-0 items-center gap-1 text-xs text-muted [direction:ltr]',
    key: 'inline-flex min-w-5 items-center justify-center rounded-[0.3125rem] bg-(--chrome-fill) px-1.5 py-0.5 font-mono text-4xs leading-3.25 text-(--chrome-ink-2)'
  }
} as const
