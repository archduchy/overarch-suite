<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'
import type { LayerPictureMask } from '@open-pencil/vue/primitives/LayerTree'

import { useEditorStore } from '@/app/editor/active-store'
import { maskThumbnail } from '@/app/editor/picture/mask-thumbnail'
import Tip from '@/components/ui/overlay/Tip.vue'

const { mask } = defineProps<{
  mask: LayerPictureMask
  ui: { button: string; picture: string }
}>()

const emit = defineEmits<{ open: [] }>()

const store = useEditorStore()
const t = useMessages('painting')
const canvas = useTemplateRef('canvas')

watch(
  [() => mask.image, canvas],
  async ([image, element], _previous, onCleanup) => {
    if (!element) return
    let isOld = false
    onCleanup(() => {
      isOld = true
    })
    const small = await maskThumbnail(store.graph, image)
    if (isOld || !small) return
    element.width = small.width
    element.height = small.height
    element.getContext('2d')?.drawImage(small, 0, 0)
  },
  { immediate: true, flush: 'post' }
)
</script>

<template>
  <Tip :label="mask.isOn ? t.openMask : t.openMaskOff" as-child>
    <button
      type="button"
      data-slot="mask"
      data-test-id="layer-mask"
      :data-off="!mask.isOn || undefined"
      :aria-label="mask.isOn ? t.openMask : t.openMaskOff"
      :class="ui.button"
      @pointerdown.stop
      @click.stop="emit('open')"
      @dblclick.stop
      @keydown.enter.stop
      @keydown.space.stop
    >
      <canvas ref="canvas" width="1" height="1" :class="ui.picture" />
    </button>
  </Tip>
</template>
