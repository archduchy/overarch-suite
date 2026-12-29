import { computed } from 'vue'

import { IS_LOCAL_APP } from '@/app/automation/mcp/local-app'
import { appRuntimeConfig } from '@/app/runtime/config'
import { appPreferences } from '@/app/settings/preferences/store'
import { isTauri } from '@/app/tauri/env'

import { resolveRecentFilesLimit } from './limit'

export const recentFilesLimit = computed({
  get: () => resolveRecentFilesLimit(appPreferences.value.files.recentLimit),
  set: (value: number) => {
    appPreferences.value = {
      ...appPreferences.value,
      files: { ...appPreferences.value.files, recentLimit: resolveRecentFilesLimit(value) }
    }
  }
})

/**
 * Whether the app lists the files a person opens: always on desktop and in the local app, in any
 * other browser only with `?recent-files`.
 */
export function recentFilesAvailable(): boolean {
  return isTauri() || IS_LOCAL_APP || appRuntimeConfig.recentFiles
}
