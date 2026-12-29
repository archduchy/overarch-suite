<script setup lang="ts">
import { computed } from 'vue'

import type { Color } from '@open-pencil/scene-graph/primitives'
import { useColorCSS, type DocumentColorVariable } from '@open-pencil/vue/controls/color-model'
import { useOptionalBindableValue } from '@open-pencil/vue/primitives/BindableValue'

import { useColorPickerPanelContext } from '@/components/color-picker-panel/context'

/** The document's color variables. `bindable`: choosing one binds the surrounding field's paint. */
const {
  variables,
  bindable = false,
  keepOpacity = false
} = defineProps<{
  variables: readonly DocumentColorVariable[]
  bindable?: boolean
  /** Takes only the color of one that is not bound, leaving the picker's opacity. */
  keepOpacity?: boolean
}>()

const ctx = useColorPickerPanelContext()
const colorCSS = useColorCSS()
const injected = useOptionalBindableValue<Color>()
const binding = computed(() => (bindable ? injected : undefined))

function choose(id: string, color: Color) {
  if (binding.value) binding.value.actions.bind(id)
  else ctx.updateColor(keepOpacity ? { ...color, a: ctx.color.a } : color)
}
</script>

<template>
  <div class="flex max-h-32 flex-col overflow-y-auto">
    <button
      v-for="variable in variables"
      :key="variable.id"
      type="button"
      class="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-start text-xs text-surface hover:bg-hover"
      data-test-id="document-color-variable"
      @click="choose(variable.id, variable.color)"
    >
      <span
        class="size-4 shrink-0 rounded border border-border"
        :style="{ background: colorCSS(variable.color) }"
      />
      <span class="truncate">{{ variable.name }}</span>
    </button>
  </div>
</template>
