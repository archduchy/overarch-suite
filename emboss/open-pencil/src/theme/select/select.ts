import { panelFieldBase } from '@open-pencil/theme'

import { motionStyles } from '../motion/styles'
import { chromeMenu, floatingSurface } from '../overlay'

/**
 * Every select list shares one row anatomy: a fixed check gutter, so labels never shift between
 * checked and unchecked rows, and group headings that line up with the labels below them.
 */
export default {
  slots: {
    trigger: [
      panelFieldBase,
      'flex items-center justify-between text-2xs chrome:cursor-pointer chrome:pe-2 chrome:chrome-sheen chrome:enabled:hover:bg-(--chrome-control-hover)'
    ],
    value: 'min-w-0 flex-1 truncate text-start',
    chevron: 'ms-1 size-3 shrink-0 text-muted chrome:size-3.5',
    content: [
      'z-[110] overflow-hidden text-2xs chrome:text-xs chrome:leading-[1.35]',
      floatingSurface,
      motionStyles.floating,
      chromeMenu
    ],
    viewport: '',
    scrollButton: 'flex h-5 cursor-default items-center justify-center text-muted',
    item: 'relative flex h-6 cursor-pointer items-center gap-2 rounded-md pe-2 ps-6 text-surface outline-none select-none data-[disabled]:pointer-events-none data-[highlighted]:bg-hover data-[disabled]:opacity-50 chrome:mb-px chrome:h-auto chrome:cursor-default chrome:rounded-(--chrome-radius-row) chrome:py-1.5 chrome:pe-2.5 chrome:ps-7.5 chrome:data-[state=checked]:bg-accent/22 chrome:data-[state=checked]:data-[highlighted]:bg-accent/34',
    indicator:
      'absolute inset-y-0 inset-s-0 inline-flex w-6 items-center justify-center text-primary chrome:w-7.5',
    label:
      'flex h-6 items-center pe-2 ps-6 text-3xs text-muted chrome:ps-2 chrome:text-[0.71875rem]',
    separator: 'mx-1 my-1 h-px bg-border chrome:mx-2 chrome:bg-(--chrome-menu-hover)'
  },
  variants: {
    /**
     * `over` lays the list on its trigger with the chosen row's label on the trigger's label, for
     * triggers that show the value; Reka sizes and clamps it to the window. `below` drops it under
     * triggers that show an icon or a mode.
     */
    placement: {
      over: { content: '' },
      below: {
        content:
          'max-h-[min(var(--reka-select-content-available-height),20rem)] min-w-[var(--reka-select-trigger-width)] chrome:min-w-[max(10rem,var(--reka-select-trigger-width))] chrome:max-w-[min(28.75rem,calc(100vw-1rem))]'
      }
    },
    padding: {
      none: { content: '' },
      sm: { content: 'p-0.5 chrome:p-1.25' },
      md: { content: 'p-1 chrome:p-1.25' }
    }
  },
  defaultVariants: {
    placement: 'below' as const,
    padding: 'md' as const
  }
}
