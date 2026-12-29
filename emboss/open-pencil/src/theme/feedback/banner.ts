import { focusStyles } from '@open-pencil/theme'

const button = [
  'flex h-7.75 shrink-0 cursor-pointer items-center rounded-full border-none px-3.5 text-xs font-medium text-surface chrome-control chrome-sheen hover:bg-(--chrome-control-hover)',
  focusStyles.ring
]

/** A notice that stays until it is put away: a card over the page, which keeps its place. */
const bannerTheme = {
  slots: {
    root: 'pointer-events-auto flex w-full max-w-160 items-center gap-3 rounded-(--chrome-radius-card) bg-(--chrome-raised) py-2.5 ps-4 pe-2.5 text-xs text-surface shadow-(--chrome-raised-shadow)',
    icon: 'size-4 shrink-0 text-warning',
    content: 'min-w-0 flex-1',
    action: button,
    dismiss: button
  }
}

export default bannerTheme
