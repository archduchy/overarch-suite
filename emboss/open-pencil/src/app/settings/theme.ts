import { askWindow } from '@/app/shell/own-window/link'

/**
 * The stored theme setting, shared by the editor, the Cloud server's pages, and the boot splash
 * every page draws before its script loads (`src/splash/theme.ts`), so they all start in one
 * theme. It depends on next to nothing, so the splash's inlined script stays small.
 */
export const APP_THEMES = ['dark', 'light', 'auto'] as const
export type AppTheme = (typeof APP_THEMES)[number]

export const THEME_STORAGE_KEY = 'open-pencil:theme'
/** What new installs and Reset start in. A stored `auto` goes on following the system. */
export const DEFAULT_THEME = 'dark' satisfies AppTheme

/** The colour of the browser's own frame around the page, where it draws one. */
const FRAME_COLORS = { dark: '#0a0a0c', light: '#f5f5f7' } as const

/** The theme in effect; a stored value that is not a theme reads as the default. */
export function resolveAppTheme(setting: unknown, prefersDark: boolean): 'dark' | 'light' {
  if (setting === 'dark' || setting === 'light') return setting
  if (setting === 'auto') return prefersDark ? 'dark' : 'light'
  return DEFAULT_THEME
}

/** Gives the page a theme: the stylesheet, the browser's own controls and scrollbars, and the window. */
export function applyPageTheme(theme: 'dark' | 'light'): void {
  document.documentElement.dataset.theme = theme
  document.documentElement.style.colorScheme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', FRAME_COLORS[theme])
  askWindow({ ask: 'look', light: theme === 'light' })
}

/** The stored setting as the page starts, or null where storage cannot be read. */
export function readStoredTheme(): string | null {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY)
  } catch {
    return null
  }
}
