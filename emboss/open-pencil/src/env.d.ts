/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />
/// <reference types="unplugin-icons/types/vue" />

/**
 * A Lucide icon's SVG markup, as unplugin-icons gives it for `?raw`. Its pattern is longer than the
 * `~icons/*` components', so TypeScript picks it for these.
 */
declare module '~icons/lucide/*?raw' {
  const svg: string
  export default svg
}

declare const __OPENPENCIL_APP_VERSION__: string
/** Whether the build is the local app (`src/app/automation/mcp/local-app.ts`). */
declare const __OPENPENCIL_LOCAL_APP__: boolean
declare const __OPENPENCIL_LOCAL_AUTOMATION_TOKEN__: string | null
declare const __OPENPENCIL_LOCAL_AUTOMATION_URL__: string
declare const __OPENPENCIL_LOCAL_AUTOMATION_HTTP_URL__: string

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<object, object, unknown>
  export default component
}

/** A module bundled with its imports into one classic script, as a string (`vite/inline-script.ts`). */
declare module '*?script' {
  const source: string
  export default source
}

/**
 * The same script for a page to load: its own file in a build, its text in development
 * (`vite/inline-script.ts`).
 */
declare module '*?script-file' {
  const script: { src: string } | { text: string }
  export default script
}
