import { focusStyles } from '@open-pencil/theme'

/** The Share panel: hosting a board, who is on it, and the board of someone else one is on. */
export default {
  slots: {
    content: 'z-50 max-h-[calc(100vh-5rem)] w-80 overflow-y-auto p-3',
    root: 'flex flex-col gap-3 text-xs text-surface',
    title: 'text-xs font-medium text-surface',
    text: 'text-xs leading-relaxed text-muted',
    note: 'text-2xs leading-relaxed text-muted',
    section: 'flex flex-col gap-1.5 border-t border-border pt-3',
    sectionTitle: 'text-2xs font-medium text-muted',
    list: 'flex flex-col gap-0.5',
    row: 'flex min-h-7 items-center gap-2',
    person: 'flex min-w-0 flex-1 flex-col',
    name: 'truncate text-xs text-surface',
    detail: 'truncate text-2xs text-muted',
    controls: 'flex shrink-0 items-center gap-1',
    setting: 'flex min-h-7 items-center justify-between gap-3',
    footer: 'flex items-center justify-between gap-2 border-t border-border pt-3',
    link: [
      'cursor-pointer self-start rounded-sm border-none bg-transparent p-0 text-xs text-primary underline-offset-2 hover:underline',
      focusStyles.ring
    ]
  }
} as const
