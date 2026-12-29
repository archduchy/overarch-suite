import { focusStyles } from '@open-pencil/theme'

/** The Prototype tab: a page's flows, or the selected layers' interactions and scrolling. */
export default {
  slots: {
    root: 'flex min-h-0 flex-1 flex-col overflow-y-auto',
    hint: 'text-2xs text-muted',
    rows: '-mx-1.5 flex flex-col',
    row: 'rounded px-1.5 data-open:bg-accent/15',
    // The whole row opens its details; the trigger names it and what it does follows.
    open: [
      'flex h-6 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded border-none bg-transparent p-0 text-start text-xs',
      focusStyles.ring
    ],
    icon: 'size-3 shrink-0 text-muted',
    trigger: 'shrink-0 text-muted',
    summary: 'min-w-0 truncate text-surface',
    option: 'flex min-h-6 items-center gap-2 text-xs text-surface',
    // Reaches over the gap under it, so a dragged action always has one to land beside.
    action:
      'relative -mb-3 flex flex-col gap-2 border-t border-border pt-3 pb-3 first:border-none first:pt-0 data-dragging:opacity-50',
    actionHead: 'flex items-center gap-1.5',
    grip: '-ms-1.5 -me-1 w-4 shrink-0 cursor-grab text-muted',
    drop: 'pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded-full bg-accent',
    // A conditional's blocks, each with its actions set in under its condition.
    blocks: 'flex flex-col gap-3',
    block: 'flex flex-col gap-2',
    blockHead: 'flex min-h-6 items-center justify-between gap-2 text-2xs text-muted',
    blockActions:
      'flex flex-col gap-3 rounded-e-sm border-s border-border ps-2 data-dropping:ring-2 data-dropping:ring-accent',
    blockAdd: 'flex flex-wrap gap-1.5',
    keys: [
      'flex h-6 w-full cursor-pointer items-center rounded border border-transparent bg-panel-field px-2 text-xs text-surface data-listening:border-accent',
      focusStyles.ring
    ]
  }
} as const
