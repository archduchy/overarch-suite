<script setup lang="ts">
import { computed, ref } from 'vue'

import { colorToHexRaw } from '@open-pencil/scene-graph/color'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { useColorCSS, useDocumentColors } from '@open-pencil/vue/controls/color-model'
import { useMessages } from '@open-pencil/vue/i18n'

import ColorVariableList from '@/components/color-picker-panel/ColorVariableList.vue'
import { useColorPickerPanelContext } from '@/components/color-picker-panel/context'
import Tip from '@/components/ui/overlay/Tip.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

/** `bindable`: choosing a variable binds the paint of the surrounding field to it. */
const { bindable = false } = defineProps<{ bindable?: boolean }>()

const ctx = useColorPickerPanelContext()
const panels = useMessages('panels')
const colorCSS = useColorCSS()
const { pageColors, variables } = useDocumentColors()

/** Where the listed colors come from. Color styles belong here as a third source. */
type Source = 'page' | 'variables'
const source = ref<Source>('page')
const sources = computed((): { value: Source; label: string }[] => [
  { value: 'page', label: panels.value.colorsOnThisPage },
  { value: 'variables', label: panels.value.colorVariables }
])

/** A swatch is named by its hex and, when see-through, its opacity. */
function hexLabel({ color, opacity }: { color: Color; opacity: number }) {
  const hex = `#${colorToHexRaw(color)}`
  return opacity < 1 ? `${hex} ${Math.round(opacity * 100)}%` : hex
}
</script>

<template>
  <div class="flex flex-col gap-1.5 border-t border-border pt-2" data-test-id="document-colors">
    <AppSelect v-model="source" :label="panels.documentColors" :options="sources" />
    <template v-if="source === 'page'">
      <p v-if="pageColors.length === 0" class="text-2xs text-muted">{{ panels.noPageColors }}</p>
      <div v-else class="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
        <Tip v-for="(entry, index) in pageColors" :key="index" :label="hexLabel(entry)">
          <button
            type="button"
            class="size-5 cursor-pointer rounded border border-border"
            :style="{ background: colorCSS({ ...entry.color, a: entry.opacity }) }"
            :aria-label="hexLabel(entry)"
            data-test-id="document-color"
            @click="ctx.updateColor({ ...entry.color, a: entry.opacity })"
          />
        </Tip>
      </div>
    </template>
    <template v-else>
      <p v-if="variables.length === 0" class="text-2xs text-muted">{{ panels.noVariablesFound }}</p>
      <ColorVariableList v-else :variables="variables" :bindable="bindable" />
    </template>
  </div>
</template>
