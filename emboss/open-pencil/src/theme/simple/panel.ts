import { focusStyles } from '@open-pencil/theme'

/** The simple editor's bar at the top of the right panel, the way back, and the line at its foot. */
export default {
  slots: {
    bar: '@container/simple flex h-10 shrink-0 items-center gap-1.5 border-b border-border px-3',
    title: 'min-w-0 truncate text-2xs font-semibold text-surface',
    // The panel's own outlines are too faint for a button that is there to be found.
    everything: 'ms-auto shrink-0 border-muted',
    zoom: 'hidden shrink-0 @3xs/simple:flex',
    back: 'flex h-10 shrink-0 items-center gap-1 border-b border-border px-2',
    foot: 'border-b border-border px-3 py-2.5 text-2xs leading-relaxed text-muted',
    link: [
      'cursor-pointer rounded-sm border-none bg-transparent p-0 text-start text-2xs font-semibold text-surface underline underline-offset-2 hover:no-underline',
      focusStyles.ring
    ]
  }
} as const
