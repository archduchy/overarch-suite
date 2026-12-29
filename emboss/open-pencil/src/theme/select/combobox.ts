import { panelFieldBase } from '@open-pencil/theme'

import { motionStyles } from '../motion/styles'
import { chromeMenu, floatingSurface } from '../overlay'

const appComboboxTheme = {
  slots: {
    trigger: [
      panelFieldBase,
      'flex w-full min-w-0 items-center justify-between aria-invalid:border-error aria-invalid:focus:ring-error/25 chrome:cursor-pointer chrome:pe-2 chrome:chrome-sheen chrome:enabled:hover:bg-(--chrome-control-hover) chrome:aria-invalid:[--chrome-control-shadow:inset_0_0_0_1px_var(--color-error)]'
    ],
    value: 'min-w-0 flex-1 truncate text-start text-surface',
    chevron: 'ms-1 size-3 shrink-0 text-muted chrome:size-3.5',
    content: [
      'z-[110] max-h-72 min-w-[var(--reka-combobox-trigger-width)] overflow-hidden text-2xs',
      floatingSurface,
      motionStyles.floating,
      chromeMenu
    ],
    search:
      'relative m-1 flex h-7 items-center rounded-md border border-border bg-input chrome:m-1.25 chrome:h-7.75 chrome:rounded-full chrome:border-0 chrome:chrome-control chrome:focus-within:chrome-ring',
    input:
      'h-full min-w-0 flex-1 bg-transparent pe-2 ps-7 text-2xs text-surface outline-none placeholder:text-muted chrome:ps-8.5 chrome:text-xs',
    searchIcon:
      'pointer-events-none absolute inset-s-2 size-3 text-muted chrome:inset-s-3.25 chrome:size-3.5',
    viewport: 'max-h-64 overflow-y-auto p-0.5 chrome:p-1.25 chrome:pt-0',
    empty: 'px-2 py-4 text-center text-2xs text-muted',
    groupLabel:
      'bg-panel px-2 py-1 text-4xs font-medium uppercase tracking-wide text-muted chrome:bg-transparent chrome:text-[0.71875rem] chrome:font-normal chrome:tracking-normal chrome:normal-case',
    item: 'relative flex min-h-8 cursor-pointer items-center gap-2 rounded py-1 pe-2 ps-6 text-surface outline-none select-none data-[disabled]:pointer-events-none data-[highlighted]:bg-hover data-[disabled]:opacity-50 chrome:cursor-default chrome:rounded-(--chrome-radius-row) chrome:ps-7.5 chrome:data-[state=checked]:bg-accent/22 chrome:data-[state=checked]:data-[highlighted]:bg-accent/34',
    indicator: 'absolute inset-s-1.5 inline-flex items-center justify-center',
    description: 'truncate font-mono text-4xs text-muted',
    meta: 'shrink-0 rounded bg-accent/10 px-1 py-px text-4xs text-primary'
  },
  variants: {
    /** The control scale in `theme/control.ts`, with the padding and text of an input that size. */
    size: {
      xs: { trigger: 'h-6 px-2', value: 'text-2xs' },
      sm: { trigger: 'h-7 px-2.5', value: 'text-xs' },
      md: { trigger: 'h-8 px-3', value: 'text-xs' },
      lg: { trigger: 'h-9 px-3 chrome:h-9', value: 'text-sm' }
    }
  },
  defaultVariants: { size: 'xs' as const }
}

export type AppComboboxTheme = typeof appComboboxTheme
export default appComboboxTheme
