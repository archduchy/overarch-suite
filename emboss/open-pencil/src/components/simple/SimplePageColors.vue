<script setup lang="ts">
import { uniqBy } from 'es-toolkit'
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import type { SelectionColor } from '@open-pencil/core'
import { colorToHexRaw } from '@open-pencil/scene-graph/color'
import { useColorCSS } from '@open-pencil/vue/controls/color-model'
import { useMessages } from '@open-pencil/vue/i18n'

import { useColorPickerPanelContext } from '@/components/color-picker-panel/context'
import Tip from '@/components/ui/overlay/Tip.vue'
import simplePaintTheme from '@/theme/simple/paint'

/** The colors the page uses already, each once; choosing one leaves the opacity as it is. */
const { colors } = defineProps<{ colors: readonly SelectionColor[] }>()

const ctx = useColorPickerPanelContext()
const panels = useMessages('panels')
const colorCSS = useColorCSS()
const styles = tv(simplePaintTheme)()
const swatches = computed(() =>
  uniqBy(
    colors.map(({ color }) => ({ color, hex: `#${colorToHexRaw(color)}` })),
    ({ hex }) => hex
  )
)
</script>

<template>
  <div
    v-if="swatches.length > 0"
    role="group"
    :aria-label="panels.colorsOnThisPage"
    :class="styles.group()"
    data-test-id="simple-page-colors"
  >
    <span aria-hidden="true" :class="styles.heading()">{{ panels.colorsOnThisPage }}</span>
    <div :class="styles.swatches()">
      <Tip v-for="{ color, hex } in swatches" :key="hex" :label="hex">
        <button
          type="button"
          :class="styles.swatch()"
          :style="{ background: colorCSS({ ...color, a: 1 }) }"
          :aria-label="hex"
          data-test-id="document-color"
          @click="ctx.updateColor({ ...color, a: ctx.color.a })"
        />
      </Tip>
    </div>
  </div>
</template>
