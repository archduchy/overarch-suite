<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import type { Color } from '@open-pencil/scene-graph/primitives'
import {
  useColorCSS,
  useDocumentColors,
  type OkHCLControls
} from '@open-pencil/vue/controls/color-model'
import { useMessages } from '@open-pencil/vue/i18n'

import ColorAreaControl from '@/components/color-picker-panel/ColorAreaControl.vue'
import ColorVariableList from '@/components/color-picker-panel/ColorVariableList.vue'
import { provideColorPickerPanel } from '@/components/color-picker-panel/context'
import EyedropperButton from '@/components/color-picker-panel/EyedropperButton.vue'
import FormatControls from '@/components/color-picker-panel/FormatControls.vue'
import StandardColorSlider from '@/components/color-picker-panel/StandardColorSlider.vue'
import NumberField from '@/components/inputs/NumberField.vue'
import SimpleHexField from '@/components/simple/SimpleHexField.vue'
import SimplePageColors from '@/components/simple/SimplePageColors.vue'
import SimplePickerMore from '@/components/simple/SimplePickerMore.vue'
import simplePaintTheme from '@/theme/simple/paint'

/**
 * Choosing a color in the simple editor: the color, its hex, its opacity, and the colors the page
 * has. The other ways to write a color and the color variables are behind More, unless the color
 * is written another way already.
 */
const {
  color,
  okhcl = null,
  bindable = false
} = defineProps<{
  color: Color
  okhcl?: OkHCLControls | null
  /** Lets a color variable chosen from the list bind the surrounding field's paint. */
  bindable?: boolean
}>()
const emit = defineEmits<{ update: [color: Color] }>()
const slots = defineSlots<{
  /** What else the picker keeps behind More. */
  more?(): unknown
}>()

const ctx = provideColorPickerPanel(
  {
    get color() {
      return color
    },
    get okhcl() {
      return okhcl
    },
    eyedropper: true
  },
  (_, next) => emit('update', next)
)

const panels = useMessages('panels')
const pickers = useMessages('panels/pickers')
const colorCSS = useColorCSS()
const styles = tv(simplePaintTheme)()
const { pageColors, variables } = useDocumentColors()
/** Only as the picker opened, so that the fields stay where they are when a format is chosen. */
const formatInUse = ctx.fieldFormat !== 'rgb'
const hasMore = computed(() => !formatInUse || variables.value.length > 0 || !!slots.more)
</script>

<template>
  <div :class="styles.rows()" data-test-id="simple-color-panel">
    <ColorAreaControl />
    <div v-if="ctx.fieldFormat !== 'okhcl'" :class="styles.row()">
      <EyedropperButton />
      <div :class="styles.slider()">
        <StandardColorSlider
          bare
          :label="pickers.hue"
          :model-value="ctx.rekaColor"
          channel="hue"
          color-space="hsl"
          :thumb-fill="colorCSS(ctx.sliderPreview.hue)"
          data-test-id="color-slider-hue"
          @update="ctx.updateRGBAHue($event.space === 'hsl' ? $event.h : 0)"
        />
      </div>
    </div>
    <SimpleHexField :color="color" @update="emit('update', $event)" />
    <!-- OkHCL has its opacity among its own sliders. -->
    <div v-if="ctx.fieldFormat !== 'okhcl'" dir="ltr" :class="styles.row()">
      <span aria-hidden="true" :class="styles.label()">{{ panels.opacity }}</span>
      <div :class="styles.slider()">
        <StandardColorSlider
          bare
          :label="panels.opacity"
          :model-value="ctx.rekaColor"
          channel="alpha"
          color-space="rgb"
          :step="1"
          checkerboard
          :thumb-fill="colorCSS(color)"
          data-test-id="color-slider-alpha"
          @update="ctx.updateRGBAAlpha($event.alpha)"
        />
      </div>
      <NumberField
        :inherit-binding="false"
        :class="styles.percent()"
        :aria-label="panels.opacity"
        suffix="%"
        :model-value="Math.round(color.a * 100)"
        :min="0"
        :max="100"
        :ui="{ leading: 'hidden', field: 'ps-1.5', display: 'ps-1.5' }"
        data-test-id="simple-picker-opacity"
        @update:model-value="ctx.updateRGBAAlpha($event / 100)"
      />
    </div>
    <FormatControls v-if="formatInUse" />
    <SimplePageColors :colors="pageColors" />
    <SimplePickerMore v-if="hasMore">
      <div v-if="!formatInUse" :class="styles.rows()">
        <FormatControls />
      </div>
      <slot name="more" />
      <div
        v-if="variables.length > 0"
        role="group"
        :aria-label="panels.colorVariables"
        :class="styles.group()"
      >
        <span aria-hidden="true" :class="styles.heading()">{{ panels.colorVariables }}</span>
        <ColorVariableList :variables="variables" :bindable="bindable" keep-opacity />
      </div>
    </SimplePickerMore>
  </div>
</template>
