<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { tv } from 'tailwind-variants'
import { computed, onBeforeUnmount } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { createPictureAdjuster, keepArrowKeys } from '@/app/editor/picture/adjust'
import type { ShownPicture } from '@/app/editor/picture/shown'
import ImageAdjustments from '@/components/fill-picker/ImageAdjustments.vue'
import pictureTheme from '@/theme/picture'

/** The picture's look: brighter, warmer, and so on. A drag or a visit to a slider is one step. */
const { picture } = defineProps<{ picture: ShownPicture }>()
const store = useEditorStore()
const messages = useMessages('picture')
const styles = tv(pictureTheme)()
const adjusted = computed(() =>
  Object.values(picture.fill.filters ?? {}).some((value) => value !== 0)
)

const adjuster = createPictureAdjuster(store, () => picture)
useEventListener(window, ['pointerup', 'pointercancel'], adjuster.endDrag)
onBeforeUnmount(adjuster.endDrag)
</script>

<template>
  <div :class="styles.adjustments()" data-test-id="picture-adjustments">
    <div
      @pointerdown.capture="adjuster.startDrag"
      @focusin="adjuster.startVisit"
      @keydown="keepArrowKeys"
    >
      <ImageAdjustments :fill="picture.fill" @update="adjuster.update" />
    </div>
    <button
      v-if="adjusted"
      type="button"
      :class="styles.textButton()"
      data-test-id="picture-reset-adjustments"
      @click="adjuster.reset"
    >
      {{ messages.resetAdjustments }}
    </button>
  </div>
</template>
