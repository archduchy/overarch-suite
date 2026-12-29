import { focusStyles } from '@open-pencil/theme'

import { motionStyles } from '../motion/styles'

const tabBarTheme = {
  slots: {
    // One block of glass across the window, on which the tabs, the round buttons, and the logo lie.
    root: 'relative z-30 flex h-10.5 shrink-0 items-center gap-2 bg-(--chrome-bar) px-3.5 shadow-(--chrome-bar-shadow) backdrop-filter-(--chrome-bar-blur)',
    start: 'flex min-w-0 items-center gap-2',
    end: 'ms-auto flex shrink-0 items-center',
    // Room for the window's buttons (`src/app/shell/own-window`), which stay on the right in a
    // mirrored interface too.
    lightsAtStart: 'w-17.5 shrink-0 ltr:hidden',
    lightsAtEnd: 'ms-2 w-17.5 shrink-0 rtl:hidden',
    // Centred on the window, on the line the lettering of every app of the family stands on.
    logo: 'pointer-events-none absolute top-2.75 left-1/2 -translate-x-1/2 data-hidden:invisible',
    block: 'flex h-8.75 min-w-0 items-center rounded-full p-0.75 chrome-glass',
    // A tab bar that is the title bar on Windows and Linux starts with the main menu
    // (`menusInTabBar` in `src/app/shell/title-bar`).
    mainMenu: 'mx-1 shrink-0 self-center',
    // Sized by its tabs until the bar runs out of room; then it scrolls and fades the clipped side.
    scroller:
      'scrollbar-none h-full min-w-0 scroll-px-8 rounded-full overflow-x-auto ltr:data-overflow-end:mask-r-from-[calc(100%-2rem)] ltr:data-overflow-start:mask-l-from-[calc(100%-2rem)] rtl:data-overflow-end:mask-l-from-[calc(100%-2rem)] rtl:data-overflow-start:mask-r-from-[calc(100%-2rem)]',
    list: 'relative flex h-full w-max items-center',
    lens: 'pointer-events-none absolute inset-y-0 inset-s-0 rounded-full chrome-lens',
    // Keyboard focus outlines the whole tab, close button included. An inset outline paints above
    // the trigger's background and stays inside the scroller, which clips a ring on the trigger.
    item: 'group/tab relative z-1 flex h-full max-w-48 min-w-24 items-center rounded-full pe-2 has-[[role=tab]:focus-visible]:chrome-ring',
    trigger:
      'flex h-full min-w-0 flex-1 cursor-pointer touch-manipulation items-center gap-1.5 ps-3 pe-2 text-xs font-medium transition-colors outline-none select-none',
    icon: 'size-3.5 shrink-0 opacity-70',
    label: 'min-w-0 flex-1 truncate',
    // Whose board it is, which gives way to the board's own name.
    host: 'max-w-20 min-w-0 shrink-[3] truncate text-muted',
    board: 'flex shrink-0 text-primary',
    close: [
      'flex size-6 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-full transition-opacity group-hover/tab:opacity-100 hover:bg-(--chrome-fill) sm:size-4.5',
      focusStyles.ring
    ],
    closeIcon: 'size-3',
    dirtyDot: 'size-1.5 shrink-0 rounded-full bg-accent',
    newIcon: 'size-4',
    // Turns a quarter while Settings is open.
    gear: ['size-3.75 data-open:rotate-90', motionStyles.turn],
    scroll: [
      'flex size-6 shrink-0 cursor-pointer touch-manipulation items-center justify-center self-center rounded-full text-muted transition-colors hover:bg-(--chrome-fill) hover:text-surface mx-0.5 data-start:order-first',
      focusStyles.ring
    ],
    scrollIcon: 'size-3.5'
  },
  variants: {
    // Home is pinned first as an icon, the way Figma's desktop app shows it.
    home: {
      true: {
        item: 'max-w-none min-w-0 pe-0',
        trigger: 'px-3'
      }
    },
    // Someone else's board shows its host's name too, which must not cost the board's own.
    guest: {
      true: { item: 'max-w-72' }
    },
    active: {
      // The lens behind the tabs is the selected background, and glides to the tab picked next.
      true: {
        item: 'text-surface',
        // A touch heavier without a change of width, as in every app of the family.
        trigger: 'text-surface [-webkit-text-stroke:0.021875rem_currentColor]',
        close: 'opacity-100'
      },
      false: {
        item: 'text-(--chrome-ink-2) hover:bg-(--chrome-fill)',
        trigger: 'text-(--chrome-ink-2)',
        close: 'opacity-0'
      }
    },
    // The desktop title bar (`src/app/shell/title-bar`) is as tall as Figma desktop's.
    titleBar: {
      true: { root: 'h-9.5' }
    }
  },
  defaultVariants: {
    active: false,
    home: false,
    guest: false,
    titleBar: false
  }
}

export type TabBarTheme = typeof tabBarTheme
export default tabBarTheme
