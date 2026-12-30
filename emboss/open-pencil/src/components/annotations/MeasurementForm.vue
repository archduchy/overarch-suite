<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { useFormCommit } from '@/app/shell/commit-field'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppInput from '@/components/ui/input/AppInput.vue'

/** A saved measurement: the text it shows instead of its distance, saved once it closes. */
const { id, distance, disabled } = defineProps<{
  id: string
  distance: string
  disabled: boolean
}>()
const emit = defineEmits<{ close: [] }>()

const store = useEditorStore()
const messages = useMessages('dev-mode')
const text = ref(store.getMeasurement(id)?.freeText ?? '')
let settled = false

function remove() {
  settled = true
  store.removeMeasurement(id)
  emit('close')
}

function save() {
  if (settled || disabled) return
  settled = true
  store.updateMeasurement(id, { freeText: text.value.trim() })
}
onBeforeUnmount(save)
useFormCommit(() => {
  save()
  emit('close')
})
</script>

<template>
  <div class="flex items-center gap-1.5">
    <AppInput
      v-model="text"
      class="min-w-0 flex-1"
      :disabled="disabled"
      :aria-label="messages.measurementText"
      :placeholder="distance"
      data-test-id="measurement-text"
      @keydown.enter="emit('close')"
    />
    <IconButton
      :label="messages.removeMeasurement"
      :disabled="disabled"
      data-test-id="measurement-remove"
      @click="remove"
    >
      <icon-lucide-trash-2 class="size-3.5" aria-hidden="true" />
    </IconButton>
  </div>
</template>
