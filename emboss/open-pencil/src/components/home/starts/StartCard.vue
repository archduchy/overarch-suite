<script setup lang="ts">
import { focusStyles } from '@open-pencil/theme'

/** One thing to start from: a preview, what it is, and how big. A blank page shows a plus. */
const {
  name,
  size,
  preview = null
} = defineProps<{
  name: string
  size: string
  preview?: string | null
}>()
</script>

<template>
  <button
    type="button"
    :class="[
      'rounded-2xl bg-panel px-2 pt-2 pb-2.75 text-start shadow-sm transition-colors hover:bg-hover motion-reduce:transition-none',
      focusStyles.ring
    ]"
  >
    <span
      class="grid h-28 grid-rows-1 place-items-center overflow-hidden rounded-[0.625rem] bg-panel-field text-muted"
    >
      <!-- The name under it says what the picture is of. -->
      <img
        v-if="preview"
        :src="preview"
        alt=""
        draggable="false"
        decoding="async"
        class="max-h-[88%] max-w-[92%] rounded-md object-contain shadow-[0_4px_14px_rgb(0_0_0/0.3)]"
      />
      <icon-lucide-plus v-else class="size-6.5" />
    </span>
    <span class="mx-1.25 mt-2.25 block truncate text-[0.8125rem] font-semibold text-surface">
      {{ name }}
    </span>
    <span class="mx-1.25 mt-px block truncate text-[0.71875rem] text-muted">{{ size }}</span>
  </button>
</template>
