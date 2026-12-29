import { focusStyles } from '@open-pencil/theme'

/** A side list of places, drawn like the Settings dialog's sections: headings and 31px rows with icons. */
export default {
  slots: {
    root: 'flex h-full w-64 shrink-0 flex-col overflow-y-auto border-e border-border bg-canvas',
    group: 'flex flex-col gap-px p-3 pb-1',
    scroll: 'flex min-h-0 flex-1 flex-col overflow-y-auto',
    footer: 'flex shrink-0 flex-col gap-px p-3',
    header: 'flex h-7 shrink-0 items-center justify-between pe-0.5 ps-2',
    title: 'text-3xs font-semibold tracking-[0.04em] text-muted uppercase',
    actions: 'flex items-center gap-0.5',
    items: 'flex flex-col gap-px',
    item: [
      'group flex h-7.75 w-full shrink-0 cursor-pointer items-center gap-2 rounded-(--chrome-radius-row) border-none bg-transparent px-2 text-start text-xs text-(--chrome-ink-2) transition-colors hover:bg-hover hover:text-surface data-[active=true]:bg-(--chrome-fill) data-[active=true]:font-medium data-[active=true]:text-surface data-[active=true]:[&>svg]:text-primary',
      focusStyles.ring
    ],
    icon: 'size-3.5 shrink-0',
    label: 'min-w-0 flex-1 truncate',
    trailing: 'flex shrink-0 items-center gap-1.5 text-2xs text-muted tabular-nums',
    attention: 'size-3.5 text-warning'
  }
} as const
