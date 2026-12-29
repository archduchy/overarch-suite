import { focusStyles } from '@open-pencil/theme'

import { motionStyles } from '@/theme/motion/styles'
import { scrollFade } from '@/theme/scroll-fade'

export default {
  slots: {
    overlay: [
      'fixed inset-0 z-40 bg-(--chrome-veil) backdrop-filter-(--chrome-veil-blur)',
      motionStyles.veil
    ],
    content: [
      'fixed top-[9vh] left-1/2 z-50 flex max-h-[82vh] -translate-x-1/2 flex-col overflow-hidden chrome-card text-surface outline-none',
      // Out from under a veil only once that has faded (see `covered`).
      'transition-[z-index] duration-(--chrome-close) ease-[step-end] motion-reduce:transition-none',
      motionStyles.grow
    ],
    header: 'flex shrink-0 items-start justify-between gap-3 px-6 pt-5.5 pb-3.5',
    heading: 'min-w-0',
    title:
      'text-[1.0625rem] leading-7.75 font-semibold tracking-[-0.015em] text-surface data-[visually-hidden=true]:sr-only',
    description: 'text-xs text-muted',
    /** What a confirmation asks: its text is the dialog, so it reads larger than a description. */
    question: 'text-[0.90625rem] leading-normal text-surface',
    close: [
      'flex h-7.75 shrink-0 cursor-pointer items-center justify-center rounded-full border-none px-3.5 text-xs font-medium text-surface chrome-control chrome-sheen hover:bg-(--chrome-control-hover)',
      motionStyles.press,
      focusStyles.ring
    ],
    body: ['min-h-0 flex-1 overflow-y-auto px-6 pt-1 pb-5.5', scrollFade],
    /** Its actions sit at the end, Cancel first and the main action last. */
    footer: 'flex shrink-0 items-center justify-end gap-2 px-6 pt-3 pb-5.5',
    /** A separate action at the start, such as Delete or Copy codes; never Cancel. */
    footerStart: 'me-auto flex min-w-0 items-center gap-2',
    /** A strip of a dialog's own layout between header and footer, lined up with them. */
    pane: ''
  },
  variants: {
    // A question over a dialog: lower than its top edge, lighter, and on a veil of its own, for
    // which the dialog below steps back to the height of the veils.
    raised: {
      true: { content: 'top-[22vh] max-h-[70vh] shadow-(--chrome-raised-shadow)' }
    },
    covered: {
      true: { content: 'z-40 transition-none' }
    },
    size: {
      sm: { content: 'w-[min(35rem,calc(100vw-2.5rem))]' },
      md: { content: 'w-[min(35rem,calc(100vw-2.5rem))]' },
      lg: { content: 'w-[min(46rem,calc(100vw-2.5rem))]' },
      xl: { content: 'w-[min(62.5rem,calc(100vw-2.5rem))]' },
      /** Nearly the whole window, for editors such as the variables dialog when expanded. */
      screen: { content: 'w-[98vw]' }
    },
    height: {
      auto: {},
      tall: { content: 'h-[min(75vh,48rem)]' },
      full: { content: 'h-[min(82vh,56rem)]' },
      screen: {
        content: [
          'top-[2vh] h-[96vh] max-h-[96vh]',
          // Below the bar of Emboss's own window, whose buttons lie over everything.
          '[[data-own-window]_&]:top-10.5 [[data-own-window]_&]:h-[calc(98vh-2.625rem)] [[data-own-window]_&]:max-h-none'
        ]
      }
    }
  }
} as const
