<script setup lang="ts">
import type { Color } from '@open-pencil/scene-graph/primitives'
import type { OkHCLControls } from '@open-pencil/vue/controls/color-model'

import ColorAreaControl from '@/components/color-picker-panel/ColorAreaControl.vue'
import { provideColorPickerPanel } from '@/components/color-picker-panel/context'
import DocumentColors from '@/components/color-picker-panel/DocumentColors.vue'
import FormatControls from '@/components/color-picker-panel/FormatControls.vue'
import HueAlphaSliders from '@/components/color-picker-panel/HueAlphaSliders.vue'

const {
  color,
  okhcl = null,
  eyedropper = false,
  bindable = false
} = defineProps<{
  color: Color
  okhcl?: OkHCLControls | null
  /** Offers sampling the canvas, for pickers that edit a document's colors. */
  eyedropper?: boolean
  /** Lets a color variable chosen from the list bind the surrounding field's paint. */
  bindable?: boolean
}>()

const emit = defineEmits<{
  update: [color: Color]
}>()

provideColorPickerPanel(
  {
    get color() {
      return color
    },
    get okhcl() {
      return okhcl
    },
    get eyedropper() {
      return eyedropper
    }
  },
  emit
)
</script>

<template>
  <div class="flex flex-col gap-2">
    <ColorAreaControl />
    <HueAlphaSliders />
    <FormatControls />
    <slot />
    <DocumentColors v-if="eyedropper" :bindable="bindable" />
  </div>
</template>
