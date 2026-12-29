<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'

import type { InlineRenameState } from '@open-pencil/vue/editor/inline-rename'

/** The name of a style or folder while it is renamed in the list. */
const { id, name, label, rename } = defineProps<{
  id: string
  name: string
  label: string
  rename: InlineRenameState<string>
}>()
// Its own component, as the pages' rename row is: a ref in the list's v-for is an array.
const input = useTemplateRef<HTMLInputElement>('input')
watch(input, (element) => {
  if (element) void rename.focusInput(element)
})
</script>

<template>
  <input
    ref="input"
    data-test-id="styles-rename-input"
    :aria-label="label"
    class="h-5 min-w-0 flex-1 rounded border border-accent bg-input px-1 text-xs text-surface outline-none"
    :value="name"
    @blur="rename.commit(id, $event)"
    @keydown.stop="rename.onKeydown"
  />
</template>
