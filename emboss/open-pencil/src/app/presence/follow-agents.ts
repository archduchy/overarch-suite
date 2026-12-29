import { computed, toValue, type MaybeRefOrGetter } from 'vue'

import type { EditorStore } from '@/app/editor/active-store'
import { appPreferences } from '@/app/settings/preferences/store'
import { documentStores } from '@/app/tabs'

import { followAgentsChanged } from './registry'

/**
 * Follow agents as a switch: the preference the chat's header and Settings both show, applied at
 * once to every open document when turned. A surface showing a document outside the tabs passes it.
 */
export function useFollowAgents(shown?: MaybeRefOrGetter<EditorStore | undefined>) {
  return computed({
    get: () => appPreferences.value.chat.followAgents,
    set: (on: boolean) => {
      appPreferences.value.chat.followAgents = on
      const store = toValue(shown)
      for (const each of new Set([...documentStores(), ...(store ? [store] : [])])) {
        followAgentsChanged(each, on)
      }
    }
  })
}
