<script setup lang="ts">
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { closeVersionHistory, versionHistoryOf } from '@/app/document/versions/history'
import { useEditorStore } from '@/app/editor/active-store'
import AppButton from '@/components/ui/button/AppButton.vue'

import { useVersionTitle } from './title'

/**
 * What the canvas shows while the version history is open but its panel is not on show, as with the
 * panels hidden or in a narrow window, and the way back to editing the document.
 */
const store = useEditorStore()
const t = useMessages('panels/versions')
const titleOf = useVersionTitle()
const history = computed(() => versionHistoryOf(store))
const message = computed(() => {
  const version = history.value?.preview?.version
  return version ? t.value.viewingVersion({ name: titleOf(version) }) : t.value.versionHistory
})
</script>

<template>
  <div
    v-if="history"
    data-test-id="version-history-banner"
    class="flex shrink-0 items-center justify-center gap-3 border-b border-border bg-panel px-3 py-1.5 text-xs text-surface"
  >
    <span role="status" class="min-w-0 truncate">{{ message }}</span>
    <AppButton variant="outline" class="shrink-0" @click="closeVersionHistory(store)">
      {{ t.closeVersionHistory }}
    </AppButton>
  </div>
</template>
