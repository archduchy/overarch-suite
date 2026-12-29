<script setup lang="ts">
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { answerSaveConflict, saveConflictPrompt } from '@/app/document/io/save/conflict'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppAlertDialogRoot from '@/components/ui/dialog/AppAlertDialogRoot.vue'
import AppDialogFooter from '@/components/ui/dialog/AppDialogFooter.vue'
import AppDialogHeader from '@/components/ui/dialog/AppDialogHeader.vue'
import { useHeldContent } from '@/components/ui/overlay/held'
import { documentCloseButtonUI, documentCloseUI } from '@/theme/document/close'

const files = useMessages('files')
const common = useMessages('common')
const menu = useMessages('menu')
const prompt = useHeldContent(saveConflictPrompt)

const heading = computed(() => {
  const name = prompt.value?.fileName ?? ''
  if (prompt.value?.reason === 'missing') return files.value.saveFileMissing({ name })
  if (prompt.value?.reason === 'read-only') return files.value.saveFileReadOnly({ name })
  return files.value.saveFileChanged({ name })
})
const description = computed(() => {
  if (prompt.value?.reason === 'missing') return files.value.saveFileMissingDescription
  if (prompt.value?.reason === 'read-only') return files.value.saveFileReadOnlyDescription
  return files.value.saveFileChangedDescription
})
/** What replacing the file is called; none for a read-only one, which cannot be replaced. */
const replaceLabel = computed(() => {
  if (prompt.value?.reason === 'read-only') return null
  return prompt.value?.reason === 'missing' ? files.value.saveFileAgain : files.value.replaceFile
})

function updateOpen(open: boolean) {
  if (!open) answerSaveConflict('cancel')
}
</script>

<template>
  <AppAlertDialogRoot :open="saveConflictPrompt !== null" @update:open="updateOpen">
    <AppDialogHeader
      :heading="heading"
      :description="description"
      :show-close="false"
      :ui="documentCloseUI"
    />
    <AppDialogFooter :ui="documentCloseUI">
      <template v-if="replaceLabel" #start>
        <AppButton color="neutral" variant="ghost" @click="answerSaveConflict('replace')">
          {{ replaceLabel }}
        </AppButton>
      </template>
      <AppButton
        color="neutral"
        variant="outline"
        :ui="documentCloseButtonUI"
        @click="answerSaveConflict('cancel')"
      >
        {{ common.cancel }}
      </AppButton>
      <AppButton
        color="primary"
        variant="solid"
        :ui="documentCloseButtonUI"
        @click="answerSaveConflict('save-as')"
      >
        {{ menu.saveAs }}
      </AppButton>
    </AppDialogFooter>
  </AppAlertDialogRoot>
</template>
