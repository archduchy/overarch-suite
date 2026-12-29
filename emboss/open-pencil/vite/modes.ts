import type { PluginOption } from 'vite'

import { browserTestPlugin } from './e2e.ts'
import { openPencilPwaPlugin } from './pwa.ts'

/** What one `vite build --mode …` builds, and how it differs from the others. */
export type BuildMode = {
  /** Its pages, by name, from the repository root. */
  pages: Record<string, string>
  outDir: string
  base: string
  /** Whether `public/` is copied in. */
  publicDir: boolean
  /** Whether agents can automate its development server. */
  automation: boolean
  /** Whether it is the local app, whose own server hands its page the MCP server's token. */
  localApp: boolean
  /** The plugins only this build adds. */
  plugins: () => PluginOption[]
}

const EDITOR_PAGE = 'index.html'
const PRESENTER_PAGE = 'pages/presenter.html'

/**
 * Every build, by mode. A mode without its own entry, such as Vite's own `development` and
 * `production`, builds the editor.
 */
const BUILD_MODES = {
  // The editor, with the desktop permission window and a deck's presenter window as pages of
  // their own.
  editor: {
    pages: {
      main: EDITOR_PAGE,
      permission: 'pages/permission.html',
      presenter: PRESENTER_PAGE
    },
    outDir: 'dist',
    base: '/',
    publicDir: true,
    automation: true,
    localApp: false,
    plugins: () => [openPencilPwaPlugin()]
  },
  // `--mode local-app`: the editor in a window of its own, served from this computer by the local
  // app's server. No service worker: that server is always there, and a cached build would hide a
  // newer one.
  'local-app': {
    pages: { main: EDITOR_PAGE, presenter: PRESENTER_PAGE },
    outDir: 'dist-local-app',
    base: '/',
    publicDir: true,
    automation: false,
    localApp: true,
    plugins: () => [openPencilPwaPlugin({ disable: true })]
  },
  // `--mode e2e`: the editor as the browser tests load it, built in development mode
  // (`build:e2e`) so the test hooks behind `import.meta.env.DEV` stay, and served by `vite preview`
  // with the automation server beside it. Bundled, a page loads in about a second where the
  // development server sends thousands of modules a load. Like that server, it registers no service
  // worker, which would keep files between tests.
  e2e: {
    pages: { main: EDITOR_PAGE, presenter: PRESENTER_PAGE },
    outDir: 'dist-e2e',
    base: '/',
    publicDir: true,
    automation: true,
    localApp: false,
    plugins: () => [openPencilPwaPlugin({ disable: true }), browserTestPlugin()]
  }
} satisfies Record<string, BuildMode>

/** The build `--mode` names. */
export function buildMode(mode: string): BuildMode {
  return new Map<string, BuildMode>(Object.entries(BUILD_MODES)).get(mode) ?? BUILD_MODES.editor
}
