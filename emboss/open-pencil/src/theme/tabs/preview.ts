import documentEntryTheme from '@/theme/home/document-entry'

const entry = documentEntryTheme.slots

/**
 * The card a tab shows while the pointer rests on it, as Figma's desktop app does: its document's
 * cover as a Home card shows it, with the name and when it was last edited. It fades in once; as
 * the pointer moves along the tabs, the same card follows and swaps what it shows at once.
 * It is part of the top bar's look, so it is drawn as the menus that open from there are.
 * `transition-none` keeps the fade's duration off its position, which would slide it between tabs.
 */
const tabPreviewTheme = {
  slots: {
    root: 'chrome-menu pointer-events-none fixed z-50 w-67 p-2 transition-none motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150 motion-safe:ease-out',
    preview:
      'flex aspect-video items-center justify-center overflow-hidden rounded-(--chrome-radius-row) bg-(--chrome-fill)',
    image: 'size-full object-contain',
    fallback: entry.fallback,
    body: 'mt-2 block min-w-0 ps-1',
    name: entry.name,
    metadata: entry.metadata
  }
} as const

export type TabPreviewTheme = typeof tabPreviewTheme
export default tabPreviewTheme
