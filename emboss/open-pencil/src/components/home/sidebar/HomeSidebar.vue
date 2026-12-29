<script setup lang="ts">
import { useMessages } from '@open-pencil/vue/i18n'

import type { HomeLocation } from '@/app/home/location'
import IconButton from '@/components/ui/button/IconButton.vue'
import { sideList } from '@/components/ui/list/side-list'

/**
 * Where the home tab can show documents from: recent files and the configured storage bucket;
 * Settings sits at its foot, as the editor's gear sits beside the file name.
 */
const { active, storage = null } = defineProps<{
  active: HomeLocation
  /** The configured storage bucket, or null when no storage is set up. */
  storage?: { label: string; detail: string } | null
}>()

const emit = defineEmits<{
  select: [location: HomeLocation]
  storageSettings: []
  settings: []
}>()

const ui = sideList()
const files = useMessages('files')
const settings = useMessages('settings')
</script>

<template>
  <nav :class="ui.root()" :aria-label="files.homeLocations">
    <div :class="ui.scroll()">
      <div :class="ui.group()">
        <button
          type="button"
          :class="ui.item()"
          :data-active="active.kind === 'recent'"
          @click="emit('select', { kind: 'recent' })"
        >
          <icon-lucide-clock :class="ui.icon()" />
          <span :class="ui.label()">{{ files.homeRecent }}</span>
        </button>
      </div>

      <div v-if="storage" :class="ui.group()">
        <div :class="ui.header()">
          <span :class="ui.title()">{{ files.homeStorage }}</span>
          <IconButton :label="files.homeStorageSettings" @click="emit('storageSettings')">
            <icon-lucide-settings-2 class="size-3.5" />
          </IconButton>
        </div>
        <div :class="ui.items()">
          <button
            type="button"
            :class="ui.item({ class: 'h-auto min-h-7.75 py-1' })"
            :data-active="active.kind === 'storage'"
            @click="emit('select', { kind: 'storage' })"
          >
            <icon-lucide-database :class="ui.icon()" />
            <!-- What the place is called comes first: its detail goes below when both don't fit. -->
            <span class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2">
              <span class="max-w-full truncate">{{ storage.label }}</span>
              <span :class="ui.trailing()">{{ storage.detail }}</span>
            </span>
          </button>
        </div>
      </div>
    </div>

    <div :class="ui.footer()">
      <button
        type="button"
        data-test-id="home-settings-trigger"
        :class="ui.item()"
        @click="emit('settings')"
      >
        <icon-lucide-settings :class="ui.icon()" />
        <span :class="ui.label()">{{ settings.title }}</span>
      </button>
    </div>
  </nav>
</template>
