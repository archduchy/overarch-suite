<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import type { Sampling } from '@open-pencil/pixels'
import { normalAngle } from '@open-pencil/vue/canvas/picture'
import { useMessages } from '@open-pencil/vue/i18n'

import type { OpenTransform, PictureMode } from '@/app/editor/picture-mode/state'
import {
  cancelTransform,
  commitTransform,
  flipTransform,
  placeTransform,
  turnTransform
} from '@/app/editor/picture-mode/transform'
import IconButton from '@/components/ui/button/IconButton.vue'
import SegmentedControl from '@/components/ui/select/SegmentedControl.vue'
import paintingTheme from '@/theme/painting'

import PictureModeNumber from './PictureModeNumber.vue'

/** The box around lifted pixels, in numbers, and what puts them down or back. */
const { mode, transform } = defineProps<{ mode: PictureMode; transform: OpenTransform }>()
const messages = useMessages('painting')
const styles = tv(paintingTheme)()
const sides = [
  { side: 'scaleX', label: 'scaleWidth' },
  { side: 'scaleY', label: 'scaleHeight' }
] as const

const percent = (side: 'scaleX' | 'scaleY') => Math.round(Math.abs(transform.placed[side]) * 100)

/** A flipped side stays flipped, whatever size is typed. */
function setPercent(side: 'scaleX' | 'scaleY', value: number) {
  const flipped = transform.placed[side] < 0 ? -1 : 1
  placeTransform(mode, { placed: { ...transform.placed, [side]: (flipped * value) / 100 } })
}

const degrees = computed(() => Math.round((transform.placed.angle * 1800) / Math.PI) / 10)
function setDegrees(value: number) {
  placeTransform(mode, {
    placed: { ...transform.placed, angle: normalAngle((value * Math.PI) / 180) }
  })
}

const samplings = computed<{ value: Sampling; label: string }[]>(() => [
  { value: 'smooth', label: messages.value.smooth },
  { value: 'hard', label: messages.value.hard }
])
</script>

<template>
  <div data-test-id="picture-transform-options">
    <PictureModeNumber
      v-for="{ side, label } in sides"
      :key="side"
      :model-value="percent(side)"
      :min="1"
      :max="10000"
      suffix="%"
      :label="messages[label]"
      :class="styles.number()"
      :data-test-id="`picture-transform-${side}`"
      @update:model-value="setPercent(side, $event)"
    />
    <PictureModeNumber
      :model-value="degrees"
      :min="-360"
      :max="360"
      suffix="°"
      :label="messages.angle"
      :class="styles.angle()"
      data-test-id="picture-transform-angle"
      @update:model-value="setDegrees"
    />
    <IconButton
      :label="messages.flipHorizontal"
      side="bottom"
      data-test-id="picture-transform-flip-h"
      @click="flipTransform(mode, 'horizontal')"
    >
      <icon-lucide-flip-horizontal-2 class="size-3.5" />
    </IconButton>
    <IconButton
      :label="messages.flipVertical"
      side="bottom"
      data-test-id="picture-transform-flip-v"
      @click="flipTransform(mode, 'vertical')"
    >
      <icon-lucide-flip-vertical-2 class="size-3.5" />
    </IconButton>
    <IconButton
      :label="messages.turnLeft"
      side="bottom"
      data-test-id="picture-transform-turn-left"
      @click="turnTransform(mode, -1)"
    >
      <icon-lucide-rotate-ccw-square class="size-3.5" />
    </IconButton>
    <IconButton
      :label="messages.turnRight"
      side="bottom"
      data-test-id="picture-transform-turn-right"
      @click="turnTransform(mode, 1)"
    >
      <icon-lucide-rotate-cw-square class="size-3.5" />
    </IconButton>
    <SegmentedControl
      :model-value="transform.how"
      :options="samplings"
      :label="messages.pixels"
      data-test-id="picture-transform-how"
      @update:model-value="placeTransform(mode, { how: $event })"
    />
    <span :class="styles.separator()" />
    <IconButton
      :label="messages.cancelTransform"
      side="bottom"
      data-test-id="picture-transform-cancel"
      @click="cancelTransform(mode)"
    >
      <icon-lucide-x class="size-3.5" />
    </IconButton>
    <IconButton
      :label="messages.applyTransform"
      side="bottom"
      data-test-id="picture-transform-apply"
      @click="commitTransform(mode)"
    >
      <icon-lucide-check class="size-3.5" />
    </IconButton>
  </div>
</template>
