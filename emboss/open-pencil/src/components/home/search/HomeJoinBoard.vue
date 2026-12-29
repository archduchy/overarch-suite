<script setup lang="ts">
import { useMessages } from '@open-pencil/vue/i18n'

import { openJoinDialog } from '@/app/collab/hosting/join'
import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'

/** "Join a board…" on Home, for the link of a board someone hosts on their computer. */
const { size = 'md', compact = false } = defineProps<{
  size?: 'md' | 'lg'
  /** Only the icon, named for assistive technology, as the phone header shows it. */
  compact?: boolean
}>()

const hosting = useMessages('collaboration/hosting')
</script>

<template>
  <IconButton
    v-if="compact"
    :label="hosting.joinInstead"
    :size="size"
    side="bottom"
    data-test-id="home-join-board"
    @click="openJoinDialog"
  >
    <icon-lucide-users class="size-4" />
  </IconButton>
  <AppButton
    v-else
    :size="size"
    variant="outline"
    data-test-id="home-join-board"
    @click="openJoinDialog"
  >
    <template #leading><icon-lucide-users class="size-3.5" /></template>
    {{ hosting.joinInstead }}
  </AppButton>
</template>
