import type { FunctionalComponent, SVGAttributes } from 'vue'

import type { OpenPencilWindowAPI } from './app/browser-bridge'
import type { OwnWindowLink } from './app/shell/own-window/link'

export {}

// `unplugin-vue-components` resolves `<icon-lucide-* />` and `<icon-ai-* />` at build time
// (`vite/app-source.ts`) without writing declarations, so templates see them through this signature.
declare module 'vue' {
  interface GlobalComponents {
    [name: `Icon${string}`]: FunctionalComponent<SVGAttributes>
  }
}

declare global {
  interface FilePickerAcceptType {
    description: string
    accept: Record<string, string[]>
  }

  interface FilePickerOptions {
    multiple?: boolean
    types?: FilePickerAcceptType[]
    suggestedName?: string
  }

  interface FileSystemHandlePermissionDescriptor {
    mode?: 'read' | 'readwrite'
  }

  interface FileSystemHandle {
    /** File System Access permissions; Chromium only. */
    queryPermission?(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>
    requestPermission?(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>
  }

  interface DataTransferItem {
    /** File System Access drag support; Chromium only. */
    getAsFileSystemHandle?(): Promise<FileSystemHandle | null>
  }

  interface Window {
    /** The line to Emboss's own window, in it alone; used through `src/app/shell/own-window/`. */
    readonly embossWindow?: OwnWindowLink
    openPencil?: OpenPencilWindowAPI
    showOpenFilePicker?(options?: FilePickerOptions): Promise<FileSystemFileHandle[]>
    showSaveFilePicker?(options?: FilePickerOptions): Promise<FileSystemFileHandle>
    mockWindowOpen?(url: string): void
    /** Browser tests' hold on the page's peer connections (`tests/helpers/collab/board.ts`). */
    boardTest?: { made(): number; cut(): void }
    /** Defined by the desktop shell; read through `src/app/tauri/capabilities.ts`. */
    readonly __OPENPENCIL_DESKTOP_CAPABILITIES__?: unknown
  }
}
