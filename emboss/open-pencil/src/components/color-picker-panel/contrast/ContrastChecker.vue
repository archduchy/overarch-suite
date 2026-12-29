<script setup lang="ts">
import { computed } from 'vue'

import type { Color } from '@open-pencil/scene-graph/primitives'
import { useContrastCheck, type ContrastCategory } from '@open-pencil/vue/controls/color-model'
import { useMessages } from '@open-pencil/vue/i18n'
import { vTestId } from '@open-pencil/vue/testing'

import AppSelect from '@/components/ui/select/AppSelect.vue'

/** Figma's contrast check: the paint against what is behind the layer. */
const { color, opacity } = defineProps<{ color: Color; opacity: number }>()
const panels = useMessages('panels')
const check = useContrastCheck(
  () => color,
  () => opacity
)
const categories = computed((): { value: ContrastCategory; label: string }[] => [
  { value: 'normal', label: panels.value.contrastNormalText },
  { value: 'large', label: panels.value.contrastLargeText },
  { value: 'graphics', label: panels.value.contrastGraphics }
])
/** Two decimals rounded down, so a ratio just short of a threshold never reads as meeting it. */
const shown = computed(() => {
  const ratio = check.ratio.value
  return ratio === null ? null : (Math.floor(ratio * 100) / 100).toFixed(2)
})
const grades = computed(() => {
  const aaa = check.passesAAA.value
  return [
    { name: 'AA', passes: check.passesAA.value },
    ...(aaa === null ? [] : [{ name: 'AAA', passes: aaa }])
  ]
})
</script>

<template>
  <div
    v-if="check.active.value"
    class="flex flex-col gap-1.5 border-t border-border pt-2"
    data-test-id="contrast-checker"
  >
    <div class="flex items-center justify-between gap-2 text-xs text-surface">
      <span v-if="shown === null" class="text-muted">{{ panels.contrastUnavailable }}</span>
      <template v-else>
        <span data-test-id="contrast-ratio">{{ panels.contrast }} {{ shown }}:1</span>
        <span class="flex items-center gap-2">
          <span
            v-for="grade in grades"
            :key="grade.name"
            class="flex items-center gap-0.5"
            :class="grade.passes ? 'text-surface' : 'text-muted'"
            :aria-label="`${grade.name}: ${grade.passes ? panels.contrastPass : panels.contrastFail}`"
            v-test-id="`contrast-${grade.name.toLowerCase()}`"
          >
            <icon-lucide-check v-if="grade.passes" class="size-3" aria-hidden="true" />
            <icon-lucide-x v-else class="size-3" aria-hidden="true" />
            {{ grade.name }}
          </span>
        </span>
      </template>
    </div>
    <AppSelect
      v-if="shown !== null"
      :label="panels.contrastCategory"
      :model-value="check.category.value"
      :options="categories"
      @update:model-value="check.setCategory"
    />
  </div>
</template>
