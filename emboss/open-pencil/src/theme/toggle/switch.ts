import { focusStyles } from '@open-pencil/theme'

const switchTheme = {
  slots: {
    root: [
      'relative inline-flex shrink-0 cursor-pointer items-center rounded-full border border-border bg-panel-field transition-colors hover:border-muted data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[disabled]:cursor-default data-[disabled]:opacity-50 chrome:border-0 chrome:bg-(--chrome-fill) chrome:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-surface)_22%,transparent)] chrome:data-[state=checked]:bg-(--chrome-switch) chrome:data-[state=checked]:shadow-none chrome:data-[disabled]:opacity-45',
      focusStyles.ring,
      // Inside, the ring would be lost on the green of a switch that is on.
      'chrome:focus-visible:outline-offset-2'
    ],
    thumb:
      'pointer-events-none block rounded-full bg-muted shadow-sm transition-transform data-[state=checked]:bg-white chrome:bg-white chrome:duration-220 chrome:ease-(--chrome-ease)'
  },
  variants: {
    size: {
      sm: {
        root: 'h-4 w-7 p-0.5 chrome:h-4.5 chrome:w-7.5',
        thumb:
          'size-3 chrome:size-3.5 data-[state=checked]:translate-x-3 rtl:data-[state=checked]:-translate-x-3'
      },
      md: {
        root: 'h-5 w-9 p-0.5 chrome:h-4.5 chrome:w-7.5',
        thumb:
          'size-4 chrome:size-3.5 data-[state=checked]:translate-x-4 rtl:data-[state=checked]:-translate-x-4 chrome:data-[state=checked]:translate-x-3 rtl:chrome:data-[state=checked]:-translate-x-3'
      }
    },
    state: {
      idle: {},
      mixed: {
        root: 'border-accent/60 bg-accent/20',
        thumb: 'translate-x-1.5 bg-accent rtl:-translate-x-1.5'
      }
    }
  },
  defaultVariants: {
    size: 'sm' as const,
    state: 'idle' as const
  }
}

export type SwitchTheme = typeof switchTheme
export default switchTheme
