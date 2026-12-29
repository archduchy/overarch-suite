import { messageStores } from '@open-pencil/vue/i18n'

import { APP_VERSION } from '@/app/runtime/version'
import type { ToastAction } from '@/app/shell/ui'
import { writeTauriClipboardText } from '@/app/tauri/clipboard'
import { isTauri } from '@/app/tauri/env'

/** An uncaught error as text to paste: the app's version, then its name, message, stack, and causes. */
export function errorDetailsText(error: unknown): string {
  const lines = [`Version ${APP_VERSION}`]
  const seen = new Set<unknown>()
  for (let link = error; link !== undefined && !seen.has(link);) {
    seen.add(link)
    const prefix = seen.size > 1 ? 'Caused by: ' : ''
    if (!(link instanceof Error)) {
      lines.push(`${prefix}${String(link)}`)
      break
    }
    const summary = `${link.name}: ${link.message}`
    // V8 repeats the summary at the top of the stack; WebKit and Gecko do not.
    const stack = link.stack ?? ''
    lines.push(prefix + (stack.startsWith(summary) ? stack : `${summary}\n${stack}`.trimEnd()))
    link = link.cause
  }
  return lines.join('\n')
}

async function copyText(text: string): Promise<void> {
  if (isTauri()) await writeTauriClipboardText(text)
  else await navigator.clipboard.writeText(text)
}

/** The action beside an error's message that copies `text`. Nothing is sent anywhere. */
export function copyDetailsAction(text: string): ToastAction {
  return {
    label: messageStores.diagnostics.get().copyErrorDetails,
    run: () =>
      void copyText(text).catch((failure: unknown) => {
        console.warn('[Errors] Could not copy the details', failure)
      })
  }
}
