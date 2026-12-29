<script setup lang="ts">
import { computed } from 'vue'

import type { Fill, ImageScaleMode } from '@open-pencil/scene-graph'
import { coverImageTransform } from '@open-pencil/scene-graph/images'
import { useMessages } from '@open-pencil/vue/i18n'

import NumberField from '@/components/inputs/NumberField.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

/** How an image or video fill sits in its layer: its mode, a tile's scale, and its turn. */
const {
  fill,
  layerSize = null,
  imageSize = null
} = defineProps<{
  fill: Fill
  /** The layer the fill is on, which a new crop starts by covering, as Fill does. */
  layerSize?: { width: number; height: number } | null
  /** The size of the image or video's frame, once it is known. */
  imageSize?: { width: number; height: number } | null
}>()
const emit = defineEmits<{ update: [fill: Fill] }>()

const panels = useMessages('panels')
const pickerMessages = useMessages('panels/pickers')
const scaleModes = computed<{ value: ImageScaleMode; label: string }[]>(() => [
  { value: 'FILL', label: pickerMessages.value.imageFill },
  { value: 'FIT', label: pickerMessages.value.imageFit },
  { value: 'CROP', label: pickerMessages.value.imageCrop },
  { value: 'TILE', label: pickerMessages.value.imageTile }
])

/**
 * Figma keeps a crop through other modes, which ignore it, but a new crop starts over from the
 * Fill framing; without the layer's or image's size the renderer frames it as Fill does.
 */
function cropStart(): Fill['imageTransform'] {
  if (!layerSize || !imageSize) return undefined
  return coverImageTransform(layerSize.width, layerSize.height, imageSize.width, imageSize.height)
}

const scaleMode = computed({
  get: () => fill.imageScaleMode ?? ('FILL' as ImageScaleMode),
  set: (mode: ImageScaleMode) => {
    if (mode === scaleMode.value) return
    const next: Fill = { ...fill, imageScaleMode: mode }
    if (mode === 'CROP') next.imageTransform = cropStart()
    emit('update', next)
  }
})

/** A tile's size as a percentage of the image's own. */
const tileScale = computed(() => Math.round((fill.scale && fill.scale > 0 ? fill.scale : 1) * 100))
function setTileScale(percent: number) {
  if (percent > 0) emit('update', { ...fill, scale: percent / 100 })
}

function rotate() {
  emit('update', { ...fill, imageRotation: ((fill.imageRotation ?? 0) + 90) % 360 })
}
</script>

<template>
  <div class="flex items-center gap-1.5">
    <AppSelect
      :ui="{ trigger: 'w-28' }"
      :model-value="scaleMode"
      :options="scaleModes"
      @update:model-value="(m) => (scaleMode = m as ImageScaleMode)"
    />
    <div v-if="scaleMode === 'TILE'" class="w-16 flex-none">
      <NumberField
        :model-value="tileScale"
        :min="1"
        suffix="%"
        :aria-label="panels.imageTileScale"
        data-test-id="fill-picker-tile-scale"
        @update:model-value="setTileScale"
      />
    </div>
    <!-- A crop holds its own turn in its transform, so only the other modes turn the image. -->
    <IconButton
      v-if="scaleMode !== 'CROP'"
      class="ms-auto"
      :label="panels.rotate90"
      data-test-id="fill-picker-rotate-image"
      @click="rotate"
    >
      <icon-lucide-rotate-cw class="size-3.5" />
    </IconButton>
  </div>
</template>
