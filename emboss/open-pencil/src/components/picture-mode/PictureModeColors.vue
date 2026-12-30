<script setup lang="ts">
import { ToolbarButton } from 'reka-ui'
import { tv } from 'tailwind-variants'
import IconSwap from '~icons/lucide/arrow-left-right'
import IconReset from '~icons/lucide/rotate-ccw'

import type { RGBColor } from '@open-pencil/pixels'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { formatShortcut } from '@open-pencil/vue/editor/commands'
import { useMessages } from '@open-pencil/vue/i18n'

import { keyOf } from '@/app/editor/picture-mode/keys'
import { pictureSettings, resetColors, swapColors } from '@/app/editor/picture-mode/settings'
import { toolTip } from '@/app/editor/toolbar/shortcuts'
import ColorPicker from '@/components/ColorPicker/ColorPicker.vue'
import ToolButton from '@/components/toolbar/ToolButton.vue'
import Tip from '@/components/ui/overlay/Tip.vue'
import paintingTheme from '@/theme/painting'

/** The color that paints and the one behind it. */
const { mobile } = defineProps<{ mobile: boolean }>()
const messages = useMessages('painting')
const styles = tv(paintingTheme)()

const SWATCHES = [
  { which: 'back', label: 'secondColor' },
  { which: 'front', label: 'mainColor' }
] as const

const toColor = ([r, g, b]: RGBColor): Color => ({ r: r / 255, g: g / 255, b: b / 255, a: 1 })
const toPixel = ({ r, g, b }: Color): RGBColor => [
  Math.round(r * 255),
  Math.round(g * 255),
  Math.round(b * 255)
]
const key = (id: 'swap-colors' | 'reset-colors') => formatShortcut(keyOf(id)) ?? ''
</script>

<template>
  <div dir="ltr" :class="styles.colors()">
    <ColorPicker
      v-for="{ which, label } in SWATCHES"
      :key="which"
      :color="toColor(pictureSettings[which])"
      :eyedropper="false"
      escape-reverts
      @update="pictureSettings[which] = toPixel($event)"
    >
      <template #trigger="{ style }">
        <ToolbarButton
          :aria-label="messages[label]"
          :style="style"
          :class="[styles.color(), styles[which]()]"
          :data-test-id="`picture-color-${which}`"
        />
      </template>
    </ColorPicker>
  </div>
  <Tip :label="toolTip(messages.swapColors, key('swap-colors'))">
    <ToolButton
      :icon="IconSwap"
      :label="messages.swapColors"
      :mobile="mobile"
      data-test-id="picture-swap-colors"
      @click="swapColors()"
    />
  </Tip>
  <Tip :label="toolTip(messages.resetColors, key('reset-colors'))">
    <ToolButton
      :icon="IconReset"
      :label="messages.resetColors"
      :mobile="mobile"
      data-test-id="picture-reset-colors"
      @click="resetColors()"
    />
  </Tip>
</template>
