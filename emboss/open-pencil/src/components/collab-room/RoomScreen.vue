<script setup lang="ts">
import { computed } from 'vue'

import type { BoardConnection } from '@open-pencil/collab/hosting'
import { useMessages } from '@open-pencil/vue/i18n'

import AppButton from '@/components/ui/button/AppButton.vue'
import AppPlaceholder from '@/components/ui/feedback/AppPlaceholder.vue'

import { roomScreen } from './ui'

/**
 * What the tab of someone else's board shows instead of the editor until the board arrives.
 * Nothing on it can edit the document.
 */
const { hostName, connection } = defineProps<{
  hostName: string
  connection: BoardConnection
}>()

const emit = defineEmits<{ leave: [] }>()

const hosting = useMessages('collaboration/hosting')
const ui = roomScreen()
const text = computed(() => {
  const messages = hosting.value
  if (connection === 'host-offline') {
    return {
      label: messages.hostOfflineTitle({ host: hostName }),
      description: messages.waitingForHostDescription
    }
  }
  if (connection === 'reconnecting') {
    return {
      label: messages.reconnectingTitle,
      description: messages.gettingDescription({ host: hostName })
    }
  }
  return {
    label: messages.gettingTitle,
    description: messages.gettingDescription({ host: hostName })
  }
})
</script>

<template>
  <div
    :class="ui.root()"
    data-test-id="room-screen"
    :data-connection="connection"
    role="status"
    aria-live="polite"
    aria-busy="true"
  >
    <AppPlaceholder
      size="page"
      label-as="h2"
      :label="text.label"
      :description="text.description"
      :ui="{ label: ui.title(), description: ui.description() }"
    >
      <template #icon>
        <icon-lucide-loader-circle :class="ui.spinner()" />
      </template>
      <template #action>
        <AppButton data-test-id="room-screen-leave" @click="emit('leave')">
          {{ hosting.leaveBoard }}
        </AppButton>
      </template>
    </AppPlaceholder>
  </div>
</template>
