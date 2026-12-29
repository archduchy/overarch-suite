<script setup lang="ts">
import { templateRef } from '@vueuse/core'
import { nextTick, ref, watch } from 'vue'

import type { DocumentKind } from '@open-pencil/scene-graph'
import { focusStyles } from '@open-pencil/theme'
import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'
import { useMessages } from '@open-pencil/vue/i18n'
import { vTestId } from '@open-pencil/vue/testing'

import { openFileDialog } from '@/app/shell/menu/use'
import { activeTab } from '@/app/tabs'
import { DOCUMENT_KIND_ICONS } from '@/components/document/kinds'
import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppInput from '@/components/ui/input/AppInput.vue'

import HomeJoinBoard from './HomeJoinBoard.vue'

const emit = defineEmits<{ 'new-document': [kind: DocumentKind] }>()

/** What a phone's Home offers to create; a wider one has them in `StartsSection.vue`. */
const CREATE_CHOICES = [
  { kind: 'design', label: 'createDesign', icon: DOCUMENT_KIND_ICONS.design },
  { kind: 'board', label: 'createBoard', icon: DOCUMENT_KIND_ICONS.board },
  { kind: 'slides', label: 'createSlides', icon: DOCUMENT_KIND_ICONS.slides }
] as const satisfies ReadonlyArray<{ kind: DocumentKind; label: string; icon: unknown }>
const query = defineModel<string>({ required: true })
defineSlots<{
  /** Where Home lists files from, as the phone header's title. */ location?: () => unknown
}>()
const menu = useMessages('menu')
const files = useMessages('files')
const { isMobile, isTouch } = useViewportKind()
const searchInput = templateRef<{ focus: (options?: FocusOptions) => void }>('searchInput')

function focusSearch(onCleanup: (cleanup: () => void) => void): void {
  // Focusing the field would raise a touch screen's keyboard over the page.
  const tab = activeTab.value
  if (isTouch.value || !tab || tab.kind === 'document') return
  const tabId = tab.id
  const previousFocus = document.activeElement
  if (previousFocus instanceof HTMLElement && previousFocus.closest('[role="tablist"]')) return
  let cancelled = false
  onCleanup(() => {
    cancelled = true
  })
  void nextTick(() => {
    if (cancelled || isTouch.value || activeTab.value?.id !== tabId) return
    if (document.activeElement !== previousFocus) return
    searchInput.value?.focus({ preventScroll: true })
  })
}

/** The phone header keeps search behind its button until it is wanted, or a search is on. */
const searchOpen = ref(false)
async function openSearch(): Promise<void> {
  searchOpen.value = true
  await nextTick()
  searchInput.value?.focus()
}

watch(
  () => activeTab.value?.id,
  (_id, _previousId, onCleanup) => focusSearch(onCleanup),
  { immediate: true, flush: 'post' }
)
</script>

<template>
  <!-- A phone: the place as the title, actions as icons, and what to create as one row. -->
  <div v-if="isMobile" class="mb-5 flex flex-col gap-3" data-test-id="home-phone-header">
    <div class="flex items-center gap-1">
      <div class="flex min-w-0 flex-1"><slot name="location" /></div>
      <IconButton
        v-if="!searchOpen && !query"
        :label="files.searchFiles"
        :size="isTouch ? 'lg' : 'md'"
        side="bottom"
        data-test-id="home-search-open"
        @click="openSearch"
      >
        <icon-lucide-search class="size-4" />
      </IconButton>
      <IconButton
        :label="menu.open"
        :size="isTouch ? 'lg' : 'md'"
        side="bottom"
        data-test-id="home-open-file"
        @click="openFileDialog"
      >
        <icon-lucide-folder-open class="size-4" />
      </IconButton>
      <HomeJoinBoard compact :size="isTouch ? 'lg' : 'md'" />
    </div>
    <AppInput
      v-if="searchOpen || query"
      ref="searchInput"
      v-model="query"
      type="search"
      name="file-search"
      autocomplete="off"
      size="md"
      :density="isTouch ? 'comfortable' : 'compact'"
      :placeholder="files.searchFiles"
      :aria-label="files.searchFiles"
      @blur="searchOpen = false"
    >
      <template #leading><icon-lucide-search class="size-4" /></template>
    </AppInput>
    <div class="grid grid-cols-3 gap-2">
      <button
        v-for="choice in CREATE_CHOICES"
        :key="choice.kind"
        type="button"
        :class="[
          'flex flex-col items-center gap-2 chrome-card px-2 py-4 text-xs font-medium text-surface transition-colors hover:bg-panel-secondary disabled:opacity-45',
          focusStyles.ring
        ]"
        v-test-id="`home-new-${choice.kind}`"
        @click="emit('new-document', choice.kind)"
      >
        <component :is="choice.icon" class="size-5 text-muted" />
        {{ files[choice.label] }}
      </button>
    </div>
  </div>
  <!-- The buttons go below the search field before it gets too short for its own words. -->
  <div v-else class="mb-6 flex flex-wrap items-center gap-3">
    <AppInput
      ref="searchInput"
      v-model="query"
      type="search"
      name="file-search"
      autocomplete="off"
      class="min-w-92 flex-1"
      size="md"
      :density="isTouch ? 'comfortable' : 'compact'"
      :placeholder="files.searchRecentAndStorageFiles"
      :aria-label="files.searchFiles"
    >
      <template #leading><icon-lucide-search class="size-4" /></template>
    </AppInput>
    <div class="flex flex-wrap items-center gap-3">
      <HomeJoinBoard :size="isTouch ? 'lg' : 'md'" />
      <AppButton
        :size="isTouch ? 'lg' : 'md'"
        variant="outline"
        data-test-id="home-open-file"
        @click="openFileDialog"
      >
        <template #leading><icon-lucide-folder-open class="size-3.5" /></template>
        {{ menu.open }}
      </AppButton>
    </div>
  </div>
</template>
