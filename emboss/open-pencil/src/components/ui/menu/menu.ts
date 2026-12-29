import { tv } from 'tailwind-variants'

import { motionStyles } from '@/theme/motion/styles'

export const menu = tv({
  slots: {
    // Reka sets only the open menu's own variable, so one chain caps every kind of menu just short
    // of the window edge; a `MenuScrollArea` inside scrolls a taller one.
    // Menus are chrome wherever they open from; every menu takes this class, so it marks them all.
    content: [
      'chrome-scope',
      'z-50 flex max-h-[calc(var(--reka-menubar-content-available-height,var(--reka-dropdown-menu-content-available-height,var(--reka-context-menu-content-available-height)))-0.5rem)] flex-col p-1.25 text-xs chrome-menu',
      motionStyles.grow
    ],
    item: 'mb-px flex cursor-default items-center gap-2 rounded-(--chrome-radius-row) py-1.5 ps-2 pe-2.5 text-xs leading-[1.35] outline-none select-none data-[disabled]:text-muted/50 data-[highlighted]:bg-hover',
    separator: 'mx-2 my-1 h-px shrink-0 bg-(--chrome-menu-hover)',
    label: 'px-2 pt-1.5 pb-0.75 text-[0.71875rem] text-muted select-none',
    /** Key glyphs read left to right in either direction: ⌘N, not N⌘. */
    shortcut: 'text-[0.71875rem] text-muted [direction:ltr] [unicode-bidi:isolate]',
    icon: 'size-3.5 text-muted',
    /** The check of an item that is on, in the room `menuCheckItem` leaves before its label. */
    indicator: 'absolute inset-s-2 text-primary',
    subTrigger:
      'mb-px flex cursor-default items-center gap-2 rounded-(--chrome-radius-row) py-1.5 ps-2 pe-2.5 text-xs leading-[1.35] outline-none select-none',
    // As in Figma and macOS menus: no scrollbar, a chevron strip over each end that has more.
    // No overscroll: WebKit's bounce takes the top past zero, which kept the top strip showing.
    scrollRoot: 'relative flex min-h-0 flex-col',
    scrollViewport: 'scrollbar-none min-h-0 flex-1 scroll-py-5 overflow-y-auto overscroll-none',
    scrollButton:
      'absolute inset-x-0 z-10 flex h-5 cursor-default items-center justify-center bg-(--chrome-menu-solid) text-muted data-[edge=bottom]:bottom-0 data-[edge=top]:top-0'
  },
  variants: {
    tone: {
      default: {
        item: 'text-surface',
        subTrigger: 'text-surface'
      },
      component: {
        item: 'text-component data-[disabled]:text-component/40 data-[highlighted]:bg-component/12',
        shortcut: 'text-component/60',
        subTrigger: 'text-component'
      }
    },
    justify: {
      between: {
        item: 'justify-between gap-6'
      },
      start: {
        item: 'justify-start'
      }
    }
  },
  defaultVariants: {
    tone: 'default',
    justify: 'between'
  }
})

interface MenuUI {
  content?: string
  item?: string
  separator?: string
  label?: string
  shortcut?: string
  icon?: string
  subTrigger?: string
}

export function useMenuUI(ui?: MenuUI) {
  const cls = menu()
  return {
    content: cls.content({ class: ui?.content }),
    item: cls.item({ class: ui?.item }),
    separator: cls.separator({ class: ui?.separator }),
    label: cls.label({ class: ui?.label }),
    shortcut: cls.shortcut({ class: ui?.shortcut }),
    icon: cls.icon({ class: ui?.icon }),
    subTrigger: cls.subTrigger({ class: ui?.subTrigger }),
    scrollRoot: cls.scrollRoot(),
    scrollViewport: cls.scrollViewport(),
    scrollButton: cls.scrollButton()
  }
}

export function menuContent(options?: { class?: string }) {
  return menu().content({ class: options?.class })
}

export function menuItem(options?: {
  tone?: 'default' | 'component'
  justify?: 'between' | 'start'
  class?: string
}) {
  return menu(options).item({ class: options?.class })
}

/** An item with room for a check before its label, which one without a check lines up with. */
export function menuCheckItem() {
  const cls = menu({ justify: 'start' })
  return { item: cls.item({ class: 'relative ps-7' }), indicator: cls.indicator() }
}

export function menuSeparator(options?: { class?: string }) {
  return menu().separator({ class: options?.class })
}
