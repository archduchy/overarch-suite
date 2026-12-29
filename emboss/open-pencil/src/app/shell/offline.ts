import { IS_TAURI } from '@/constants'

/**
 * Registers the web app's service worker, which keeps the editor's own files so it opens offline.
 * A newer build takes over once every tab of the older one is closed; nothing asks about it.
 */
export function keepAvailableOffline(): void {
  // Plain HTTP away from localhost has no service workers, as some browsers do not.
  if (IS_TAURI || !('serviceWorker' in navigator)) return
  // Imported when called: tests load this module, and only Vite supplies the plugin's modules.
  void import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true }))
}
