<script setup lang="ts">
import { useMessages } from '@open-pencil/vue/i18n'

import type { EditorStore } from '@/app/editor/active-store'
import { useFollowAgents } from '@/app/presence/follow-agents'
import IconButton from '@/components/ui/button/IconButton.vue'

/**
 * Whether the view follows our AI agents while they work, from the chat's header; Settings has
 * the same switch. A surface showing a document outside the tabs names it.
 */
const { store } = defineProps<{ store?: EditorStore }>()
const ai = useMessages('ai')
const following = useFollowAgents(() => store)
</script>

<template>
  <IconButton
    :label="following ? ai.stopFollowingAgents : ai.followAgents"
    :active="following"
    size="sm"
    data-test-id="chat-follow-agents"
    @click="following = !following"
  >
    <icon-lucide-locate-fixed class="size-3.5" />
  </IconButton>
</template>
