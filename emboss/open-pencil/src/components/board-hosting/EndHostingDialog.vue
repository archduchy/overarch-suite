<script setup lang="ts">
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { answerEndHosting, endHostingPrompt } from '@/app/collab/hosting/end-prompt'
import AppConfirmationDialog from '@/components/ui/dialog/AppConfirmationDialog.vue'
import { useHeldContent } from '@/components/ui/overlay/held'

/** Asks before closing a tab or stopping cuts off the people on a board hosted here. */
const hosting = useMessages('collaboration/hosting')
const prompt = useHeldContent(endHostingPrompt)
const closes = computed(() => prompt.value?.action === 'close')
const description = computed(() => {
  const guests = prompt.value?.guests ?? 0
  return closes.value
    ? hosting.value.closeDescription(guests)
    : hosting.value.stopDescription(guests)
})
</script>

<template>
  <AppConfirmationDialog
    :open="endHostingPrompt !== null"
    :heading="hosting.endTitle"
    :description="description"
    :cancel-label="hosting.keepHosting"
    :confirm-label="closes ? hosting.closeAnyway : hosting.stopHosting"
    tone="danger"
    @confirm="answerEndHosting(true)"
    @cancel="answerEndHosting(false)"
    @update:open="(open: boolean) => !open && answerEndHosting(false)"
  />
</template>
