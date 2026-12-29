import { floatingSurface } from '@/theme/overlay'

/** Someone waiting to come onto a board, as a card over whatever the host is doing. */
export default {
  slots: {
    root: ['pointer-events-auto flex w-full max-w-96 items-center gap-2.5 p-3', floatingSurface],
    icon: 'size-4 shrink-0 text-muted',
    content: 'flex min-w-0 flex-1 flex-col',
    title: 'truncate text-xs font-medium text-surface',
    description: 'truncate text-2xs text-muted'
  }
} as const
