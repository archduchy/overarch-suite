<script setup lang="ts">
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'

import type { BoardNoticeState } from './notice'
import { endText } from './texts'
import { roomNotice } from './ui'

const { notice } = defineProps<{ notice: BoardNoticeState }>()
const emit = defineEmits<{ leave: []; dismiss: [] }>()

const messages = useMessages('collaboration')
const hosting = useMessages('collaboration/hosting')
const ui = roomNotice()

const text = computed(() => {
  const texts = hosting.value
  if (notice.kind === 'copy') {
    return { title: endText(texts, notice.reason), description: texts.copyKept }
  }
  if (notice.connection === 'reconnecting') {
    return { title: texts.reconnectingTitle, description: texts.reconnectingDescription }
  }
  const host = notice.hostName
  return {
    title: texts.hostOfflineTitle({ host }),
    description: notice.mayKeepCopy
      ? texts.hostOfflineCopy({ host })
      : texts.hostOfflineNoCopy({ host })
  }
})
</script>

<template>
  <div :class="ui.root()" role="status" data-test-id="board-notice" :data-kind="notice.kind">
    <icon-lucide-log-out v-if="notice.kind === 'copy'" :class="ui.icon()" aria-hidden="true" />
    <icon-lucide-loader-circle
      v-else-if="notice.connection === 'reconnecting'"
      :class="ui.spinner()"
      aria-hidden="true"
    />
    <icon-lucide-wifi-off v-else :class="ui.icon()" aria-hidden="true" />
    <div :class="ui.content()">
      <span :class="ui.title()">{{ text.title }}</span>
      <span :class="ui.description()">{{ text.description }}</span>
    </div>
    <IconButton
      v-if="notice.kind === 'copy'"
      :label="messages.dismiss"
      data-test-id="board-notice-dismiss"
      @click="emit('dismiss')"
    >
      <icon-lucide-x class="size-3.5" />
    </IconButton>
    <AppButton
      v-else-if="notice.connection === 'host-offline'"
      variant="outline"
      class="shrink-0"
      data-test-id="board-notice-leave"
      @click="emit('leave')"
    >
      {{ hosting.leaveBoard }}
    </AppButton>
  </div>
</template>
