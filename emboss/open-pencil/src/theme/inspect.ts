/** Inspecting a layer: its values as rows, its box, and its CSS. */
export default {
  slots: {
    row: 'group/row flex min-h-6 min-w-0 items-center gap-2 text-xs',
    name: 'shrink-0 text-muted',
    value: 'min-w-0 flex-1 truncate text-end text-surface',
    copy: 'opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100',
    border:
      'grid grid-cols-[1.75rem_minmax(0,1fr)_1.75rem] grid-rows-[1.25rem_auto_1.25rem] place-items-center rounded-md border border-dashed border-border text-2xs text-muted',
    padding:
      'col-start-2 row-start-2 grid w-full grid-cols-[1.75rem_minmax(0,1fr)_1.75rem] grid-rows-[1.25rem_auto_1.25rem] place-items-center rounded bg-input',
    side: 'min-w-0 truncate data-[side=bottom]:col-start-2 data-[side=bottom]:row-start-3 data-[side=left]:col-start-1 data-[side=left]:row-start-2 data-[side=right]:col-start-3 data-[side=right]:row-start-2 data-[side=top]:col-start-2 data-[side=top]:row-start-1',
    size: 'col-start-2 row-start-2 w-full truncate rounded-sm bg-panel px-1 py-1.5 text-center text-surface',
    css: 'max-h-80 overflow-auto rounded-md bg-input p-2 font-mono text-2xs whitespace-pre text-surface select-text',
    note: 'flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-start text-xs text-surface'
  },
  variants: {
    // A viewer reads the notes; a press on one opens it only for who may change it.
    embedded: { false: { note: 'hover:bg-hover' } }
  }
} as const
