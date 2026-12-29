import { focusStyles } from '@open-pencil/theme'

import { scrollFade } from '@/theme/scroll-fade'

export default {
  slots: {
    root: 'flex min-h-0 min-w-0 flex-1 flex-col data-[orientation=vertical]:flex-row',
    // Upright, the list scrolls down when the window is too low for it. It fades instead of taking
    // a scrollbar, which would stand beside the one of the page it leads to.
    list: [
      'data-[orientation=vertical]:scrollbar-none data-[orientation=vertical]:min-h-0 data-[orientation=vertical]:overflow-x-hidden data-[orientation=vertical]:overflow-y-auto data-[orientation=vertical]:scroll-py-6',
      scrollFade,
      'flex min-w-0 shrink-0 gap-1 overflow-x-auto p-2 chrome:gap-px chrome:data-[orientation=vertical]:w-50 chrome:data-[orientation=vertical]:border-e-0 chrome:data-[orientation=vertical]:ps-4 data-[orientation=vertical]:w-40 data-[orientation=vertical]:flex-col data-[orientation=vertical]:border-e data-[orientation=vertical]:border-border'
    ],
    trigger: [
      'flex shrink-0 cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-start text-xs text-muted transition-colors hover:bg-hover hover:text-surface disabled:cursor-default disabled:opacity-50 data-[state=active]:bg-hover data-[state=active]:text-surface chrome:h-7.75 chrome:rounded-(--chrome-radius-row) chrome:text-(--chrome-ink-2) chrome:data-[state=active]:bg-(--chrome-fill) chrome:data-[state=active]:font-medium chrome:data-[state=active]:text-surface chrome:data-[state=active]:[&_[data-slot=leading]]:text-primary',
      focusStyles.ring
    ],
    // A group's name above its tabs, styled as the side list's group titles (list/side-list.ts).
    heading:
      'px-2 pt-3 pb-1 text-2xs font-semibold text-muted select-none first:pt-1 chrome:text-3xs chrome:tracking-[0.04em] chrome:uppercase',
    icon: 'flex size-3.5 shrink-0 items-center justify-center',
    label: 'min-w-0',
    trailing: 'ms-auto shrink-0',
    content: ['min-h-0 min-w-0 flex-1', focusStyles.ringInset]
  }
} as const
