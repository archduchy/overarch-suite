<script setup lang="ts">
import { computed } from 'vue'

import { formatShortcut } from '@open-pencil/vue/editor/commands'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { canPrototype, playPrototype } from '@/app/editor/prototype/open'
import { appMenuShortcut } from '@/app/shell/menu/shortcut'
import IconButton from '@/components/ui/button/IconButton.vue'

/** Plays the page's prototype from the selected frame or its first flow. Designs only. */
const store = useEditorStore()
const messages = useMessages('prototype')
const shown = computed(() => canPrototype(store))
</script>

<template>
  <IconButton
    v-if="shown"
    :label="
      messages.playShortcut({ shortcut: formatShortcut(appMenuShortcut('play-prototype')) ?? '' })
    "
    data-test-id="prototype-play"
    @click="playPrototype(store)"
  >
    <icon-lucide-monitor-play class="size-3.5" />
  </IconButton>
</template>
