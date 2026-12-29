import { focusStyles } from '@open-pencil/theme'

/** The tour's card over the editor, and the ring around what its step is about. */
export default {
  slots: {
    // Over the editor and its toolbar, under pickers, menus, and dialogs.
    root: [
      'fixed z-36 flex flex-col gap-1.5 rounded-(--chrome-radius-card) bg-(--chrome-raised) p-4 text-surface shadow-(--chrome-raised-shadow)',
      'data-gliding:transition-[translate] data-gliding:duration-440 data-gliding:ease-(--chrome-ease) motion-reduce:transition-none'
    ],
    top: 'flex h-6 items-center gap-2 text-xs text-muted',
    done: 'flex items-center gap-1 font-semibold text-surface',
    doneIcon: 'size-3.5 shrink-0',
    stop: 'ms-auto',
    skip: 'mx-1.5',
    title: [
      'rounded-sm text-base leading-snug font-semibold tracking-[-0.015em]',
      focusStyles.ring
    ],
    text: 'text-[0.8125rem] leading-relaxed',
    hint: 'text-xs leading-relaxed text-muted',
    actions: 'mt-2 flex flex-wrap items-center justify-end gap-1.5',
    first: '-ms-1 me-auto',
    // The soft band sets it apart from the keyboard's focus, a thin line of the same color.
    ring: 'pointer-events-none fixed rounded-lg outline-2 outline-accent shadow-[0_0_0_0.4375rem_color-mix(in_oklab,var(--color-accent)_28%,transparent)]'
  },
  variants: {
    // Menus and pickers are at 50.
    over: { true: { ring: 'z-60' }, false: { ring: 'z-35' } }
  },
  defaultVariants: { over: false }
} as const
