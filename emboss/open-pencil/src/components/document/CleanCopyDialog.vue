<script setup lang="ts">
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'
import { vTestId } from '@open-pencil/vue/testing'

import { cleanCopyQuestion, saveCleanCopy } from '@/app/document/clean-copy'
import { cleanCopyParts } from '@/app/document/clean-copy/parts'
import AppConfirmationDialog from '@/components/ui/dialog/AppConfirmationDialog.vue'
import { useHeldContent } from '@/components/ui/overlay/held'

/** Says what a clean copy goes without and what stays in it, before the person picks its file. */
const messages = useMessages('files')
const question = useHeldContent(cleanCopyQuestion)

const parts = computed(() =>
  question.value ? cleanCopyParts(question.value.goes, messages.value) : []
)

function save() {
  const { value } = cleanCopyQuestion
  cleanCopyQuestion.value = null
  if (value) void saveCleanCopy(value.store)
}
</script>

<template>
  <AppConfirmationDialog
    :open="cleanCopyQuestion !== null"
    :heading="messages.cleanCopyTitle"
    :description="messages.cleanCopyText"
    :confirm-label="messages.cleanCopySave"
    data-test-id="clean-copy-dialog"
    @confirm="save"
    @update:open="(open: boolean) => !open && (cleanCopyQuestion = null)"
  >
    <section
      v-for="part in parts"
      :key="part.id"
      class="flex flex-col gap-1 text-xs text-surface"
      v-test-id="`clean-copy-${part.id}`"
    >
      <h3 class="font-medium">{{ part.title }}</h3>
      <ul class="flex list-disc flex-col gap-0.5 ps-4 text-muted">
        <li v-for="line in part.lines" :key="line">{{ line }}</li>
      </ul>
    </section>
  </AppConfirmationDialog>
</template>
