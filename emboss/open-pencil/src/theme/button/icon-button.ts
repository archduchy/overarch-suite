import { chromeStyles, focusStyles } from '@open-pencil/theme'

/** Chrome's round button: the bar's glass at the height of the buttons beside it. */
const chromeRound =
  'chrome:rounded-full chrome:border-0 chrome:text-surface chrome:chrome-glass chrome:enabled:hover:bg-(--chrome-glass-hover)'

export default {
  // A button that opens a menu or popover reads as open while it is (`aria-expanded`); its
  // trigger's own `data-state` is replaced by the button's on and off.
  base: [
    'flex cursor-pointer items-center justify-center bg-transparent text-muted hover:bg-hover hover:text-surface aria-expanded:bg-hover aria-expanded:text-surface',
    focusStyles.ring,
    chromeStyles.press,
    chromeStyles.disabled
  ],
  variants: {
    size: {
      xs: 'h-6 w-6 rounded border border-transparent text-sm leading-none chrome:rounded-[0.4375rem] chrome:border-0 chrome:bg-(--chrome-fill) chrome:text-surface',
      sm: [
        'h-7 w-7 rounded-md border border-transparent text-sm leading-none chrome:size-7.5',
        chromeRound
      ],
      md: [
        'h-8 w-8 rounded-md border border-transparent text-base leading-none chrome:size-7.5',
        chromeRound
      ],
      lg: ['h-9 w-9 rounded-md border border-transparent text-base leading-none', chromeRound]
    },
    /** A button that opens a menu shows a chevron after its icon and grows to fit it. */
    menu: {
      true: 'w-auto gap-0.5 px-1 chrome:w-auto chrome:px-2',
      false: ''
    },
    active: {
      true: 'border-accent text-primary chrome:bg-(--chrome-fill) chrome:text-primary'
    },
    disabled: {
      true: 'cursor-not-allowed opacity-50 hover:bg-transparent hover:text-muted'
    }
  },
  defaultVariants: {
    size: 'sm' as const,
    menu: false as const,
    active: false as const,
    disabled: false as const
  }
}
