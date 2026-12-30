<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, onMounted, onUnmounted, useTemplateRef, watch } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import type { ViewportTransform } from '@open-pencil/core/geometry'
import { HAND_GRAB_CURSOR, toolCursor, ZOOM_OUT_CURSOR } from '@open-pencil/vue/editor/tool-cursor'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { pasteIntoPicture } from '@/app/editor/picture-mode/entry'
import { picksColor } from '@/app/editor/picture-mode/gesture'
import { leavePicture } from '@/app/editor/picture-mode/open'
import { showsTip, usePictureOverlay } from '@/app/editor/picture-mode/overlay'
import { usePicturePointer } from '@/app/editor/picture-mode/pointer'
import { pressPictureKey } from '@/app/editor/picture-mode/press'
import { isDrawing, pictureMode } from '@/app/editor/picture-mode/state'
import { nudgePixels } from '@/app/editor/picture-mode/transform'
import paintingTheme from '@/theme/painting'

/**
 * What takes the pointer while a picture is open, over the whole canvas. It is there only then, so
 * nothing listens or draws outside picture mode.
 */
const { view } = defineProps<{ view: ViewportTransform }>()
const store = useEditorStore()
const mode = pictureMode(store)
const messages = useMessages('painting')
const styles = tv(paintingTheme)()
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')

const { pointer } = usePicturePointer(canvas, store, mode, () => view)
usePictureOverlay(canvas, mode, pointer, () => view)

const press = (id: string, event?: KeyboardEvent) => pressPictureKey(store, mode, id, event)
onMounted(() => {
  mode.press = press
  canvas.value?.focus({ preventScroll: true })
})
onUnmounted(() => {
  // Another pane may have taken the picture over already.
  if (mode.press === press) mode.press = null
})

// A preview or a presentation shows the design, and what only shows is not painted on.
watch(
  () => {
    const { edits, live } = resolveEditorProfile(store.state)
    return edits && live === null && !store.state.presentation && !store.state.prototype
  },
  (editable) => {
    if (!editable) void leavePicture(store)
  }
)

const cursor = computed(() => {
  if (pointer.panning) return HAND_GRAB_CURSOR
  if (pointer.space || mode.tool === 'hand') return toolCursor('HAND')
  if (mode.transform) return 'move'
  if (picksColor(mode.tool, pointer.alt)) return toolCursor('EYEDROPPER')
  if (mode.tool === 'zoom') return pointer.alt ? ZOOM_OUT_CURSOR : toolCursor('ZOOM')
  if (mode.tool === 'move') return 'move'
  return showsTip(mode, pointer) ? 'none' : 'crosshair'
})

const ARROWS: Readonly<Partial<Record<string, readonly [number, number]>>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1]
}
/** With Shift the arrows move this much further. */
const FAR = 10

function nudge(event: KeyboardEvent) {
  const arrow = ARROWS[event.key]
  if (!arrow || event.ctrlKey || event.metaKey || event.altKey) return
  if (mode.tool !== 'move' && !mode.transform) return
  event.preventDefault()
  const by = event.shiftKey ? FAR : 1
  nudgePixels(mode, arrow[0] * by, arrow[1] * by)
}

function holdView(event: WheelEvent) {
  if (!isDrawing(mode)) return
  event.preventDefault()
  event.stopPropagation()
}

function dropPicture(event: DragEvent) {
  const files = [...(event.dataTransfer?.files ?? [])]
  void pasteIntoPicture(store, files.find(({ type }) => type.startsWith('image/')) ?? null)
}

const area = computed(() => {
  const { session } = mode
  return session ? messages.value.area({ width: session.width, height: session.height }) : ''
})
</script>

<template>
  <div
    :class="styles.layer()"
    data-test-id="picture-mode"
    @wheel.capture="holdView"
    @dragover.prevent
    @drop.prevent="dropPicture"
  >
    <canvas
      ref="canvas"
      tabindex="-1"
      role="img"
      :aria-label="area"
      :style="{ cursor }"
      :class="styles.canvas()"
      data-test-id="picture-mode-canvas"
      @keydown="nudge"
    />
    <span role="status" class="sr-only">{{ messages.opened }}</span>
  </div>
</template>
