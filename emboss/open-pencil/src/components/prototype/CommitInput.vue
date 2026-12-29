<script setup lang="ts">
import { ref, watch } from 'vue'

import AppInput from '@/components/ui/input/AppInput.vue'

/** A line of text set once it is finished: on Enter or on leaving the field. */
const {
  value,
  label,
  name,
  type = 'text',
  required = false,
  disabled = false
} = defineProps<{
  value: string
  label: string
  /** The field's `data-property`. */
  name: string
  type?: 'text' | 'url'
  /** Puts the last value back when the field is left empty. */
  required?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ commit: [value: string] }>()

const draft = ref(value)
watch(
  () => value,
  (next) => (draft.value = next)
)

function commit() {
  const next = draft.value.trim()
  if (next === value || (required && !next)) draft.value = value
  else emit('commit', next)
}
function finish(event: KeyboardEvent) {
  if (event.target instanceof HTMLElement) event.target.blur()
}
</script>

<template>
  <AppInput
    v-model="draft"
    tone="panel"
    size="xs"
    :type="type"
    :disabled="disabled"
    :aria-label="label"
    :data-property="name"
    @change="commit"
    @keydown.enter="finish"
  />
</template>
