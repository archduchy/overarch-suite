import { motionStyles } from '@/theme/motion/styles'

/**
 * A toast is a small card at the top right, under the bar, with an edge in the colour of its kind:
 * blue for a notice, orange for a warning, red for an error. It opens out of that edge and closes
 * back into it (`src/app/shell/grow/toasts.ts`).
 */
const toastTheme = {
  slots: {
    root: 'chrome-toast flex min-h-9 max-w-[min(26.25rem,calc(100vw-2rem))] items-center gap-3 border-s-3 border-(--chrome-toast-edge) py-2.25 text-xs text-surface data-[swipe=cancel]:translate-y-0 data-[swipe=cancel]:transition-transform motion-reduce:data-[swipe=cancel]:transition-none data-[swipe=move]:translate-y-[var(--reka-toast-swipe-move-y)]',
    icon: 'size-3.5 shrink-0',
    content: 'min-w-0 flex-1',
    message: 'select-text',
    count: 'ms-1.5 text-muted tabular-nums',
    progress: 'mt-1.5',
    action: 'shrink-0',
    // The buttons reach into the padding, so a toast of one line stays as low with them as without.
    controls: '-my-1.5 flex shrink-0 items-center gap-1'
  },
  variants: {
    // Buttons bring their own padding, so a toast that ends in one keeps a narrow edge there.
    trailing: {
      true: { root: 'ps-3.5 pe-2' },
      false: { root: 'px-3.5' }
    },
    // Work in progress spins a muted icon, and AppProgress draws the bar; a warning or an error
    // keeps its own colour.
    progress: {
      none: {},
      determinate: { icon: ['text-muted', motionStyles.spinner] },
      indeterminate: { icon: ['text-muted', motionStyles.spinner] }
    }
  },
  defaultVariants: { trailing: false, progress: 'none' as const }
} as const

export default toastTheme
