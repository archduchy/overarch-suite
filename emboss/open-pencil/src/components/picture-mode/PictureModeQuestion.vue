<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { pictureMode, type PictureQuestion } from '@/app/editor/picture-mode/state'
import AppConfirmationDialog from '@/components/ui/dialog/AppConfirmationDialog.vue'

/** Asks before something about a picture is given up. */
const mode = pictureMode(useEditorStore())
const messages = useMessages('painting')

/** The question asked last, whose words stay while the dialog fades away. */
const asked = ref<PictureQuestion['about']>('flatten')
watch(
  () => mode.question,
  (question) => {
    if (question) asked.value = question.about
  },
  { immediate: true }
)
const open = computed({
  get: () => mode.question !== null,
  set(shown) {
    if (!shown) mode.question = null
  }
})
const words = computed(() => {
  const t = messages.value
  return {
    flatten: { heading: t.flattenTitle, description: t.flattenText, confirm: t.flatten },
    'replace-mask': {
      heading: t.replaceMaskTitle,
      description: t.replaceMaskText,
      confirm: t.replaceMask
    },
    forget: { heading: t.forgetTitle, description: t.forgetText, confirm: t.forget }
  }[asked.value]
})

function confirm() {
  const { question } = mode
  mode.question = null
  void question?.yes()
}
</script>

<template>
  <AppConfirmationDialog
    v-model:open="open"
    :heading="words.heading"
    :description="words.description"
    :confirm-label="words.confirm"
    data-test-id="picture-question"
    @confirm="confirm"
  />
</template>
