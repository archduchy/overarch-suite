import { focusStyles } from '@open-pencil/theme'

const segmentedControlTheme = {
  slots: {
    root: 'inline-flex items-center gap-0.5 rounded bg-panel-field p-0.5 hover:bg-panel-field-hover chrome:relative chrome:gap-0 chrome:rounded-full chrome:bg-(--chrome-fill) chrome:shadow-(--chrome-control-shadow)',
    item: [
      'flex h-5 min-w-max flex-auto cursor-pointer items-center justify-center gap-1 rounded-sm text-muted hover:bg-hover hover:text-surface data-[state=on]:bg-hover data-[state=on]:text-surface data-[state=on]:hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 chrome:relative chrome:z-1 chrome:h-6.75 chrome:rounded-full chrome:px-3 chrome:text-2xs chrome:font-medium chrome:text-(--chrome-ink-2) chrome:hover:bg-transparent chrome:data-[state=on]:bg-transparent chrome:data-[state=on]:text-surface chrome:data-[state=on]:hover:bg-transparent',
      focusStyles.ring
    ],
    /** The pill behind the chosen option, which glides to the next one. */
    lens: 'pointer-events-none absolute inset-y-0.5 inset-s-0 rounded-full bg-(--chrome-segment) shadow-[var(--chrome-mark),0_1px_3px_rgb(0_0_0/0.12)]'
  },
  variants: {
    size: {
      sm: { item: 'px-1.5 text-2xs' },
      md: { item: 'px-2 text-2xs' },
      touch: { item: 'h-10 min-w-10 px-2 text-xs chrome:h-10' }
    }
  },
  defaultVariants: {
    size: 'sm' as const
  }
}

export type SegmentedControlTheme = typeof segmentedControlTheme
export default segmentedControlTheme
