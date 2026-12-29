import { underWindowBar } from '@/theme/under-window-bar'

/** A prototype playing full window: its canvas, the hints a missed click shows, and its bar. */
export default {
  slots: {
    root: ['fixed inset-0 z-50 overflow-hidden bg-black outline-none', underWindowBar],
    canvas: 'block size-full touch-none',
    // Where a click would have done something, shown for a moment, as Figma's hints are.
    hint: 'pointer-events-none absolute rounded-sm bg-accent/25 ring-1 ring-accent',
    bar: 'absolute inset-x-0 bottom-4 mx-auto flex w-max max-w-[calc(100vw-2rem)] items-center gap-1 rounded-lg border border-border bg-panel p-1 text-xs text-surface shadow-lg transition-opacity duration-150 focus-within:opacity-100 data-idle:opacity-0 motion-reduce:transition-none',
    count: 'min-w-14 px-1 text-center text-muted tabular-nums',
    flows: 'w-36',
    sizing: 'w-32'
  }
} as const
