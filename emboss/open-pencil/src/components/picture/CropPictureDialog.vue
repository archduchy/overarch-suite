<script setup lang="ts">
import { useElementSize, useWindowSize } from '@vueuse/core'
import { tv } from 'tailwind-variants'
import { computed, useId, useTemplateRef } from 'vue'

import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'
import { useMessages } from '@open-pencil/vue/i18n'
import { vTestId } from '@open-pencil/vue/testing'

import { useEditorStore } from '@/app/editor/active-store'
import { CROP_SHAPES, useCrop, type CropShape } from '@/app/editor/picture/crop/use-crop'
import type { CropHandle } from '@/app/editor/picture/crop/window'
import { pictureState } from '@/app/editor/picture/state'
import { useImageFill } from '@/components/fill-picker/useImageFill'
import NumberField from '@/components/inputs/NumberField.vue'
import { tabOn } from '@/components/picture-mode/tab-order'
import AppButton from '@/components/ui/button/AppButton.vue'
import { AppDialogCancel, AppFormDialog } from '@/components/ui/dialog'
import LeftToRight from '@/components/ui/direction/LeftToRight.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import pictureTheme from '@/theme/picture'

/**
 * Crops a picture in a window of its own: a frame over the whole picture, dragged by mouse or
 * finger, moved with the arrow keys, or typed. The picture is shown as its layer holds it, upright,
 * so a turned or mirrored layer is cropped as simply as any other. Nothing changes until Apply.
 */
const store = useEditorStore()
const messages = useMessages('picture')
const styles = tv(pictureTheme)()
const state = pictureState(store)
const crop = useCrop(store)
const { subject, frame, shape, stretched } = crop
const frameHintId = useId()

const open = computed({
  get: () => state.cropping !== null,
  set: (value) => {
    if (!value) state.cropping = null
  }
})

const { url } = useImageFill(() => subject.value?.picture.hash)

const room = useTemplateRef<HTMLElement>('room')
const { width: roomWidth } = useElementSize(room)
const { height: windowHeight } = useWindowSize()
/** The most of the window's height the picture takes, so the fields stay in view under it. */
const TALLEST = 0.42
/** How large one of the layer's own pixels is shown. */
const scale = computed(() => {
  const bounds = subject.value?.bounds
  if (!bounds || roomWidth.value <= 0) return 0
  return Math.min(roomWidth.value / bounds.width, (windowHeight.value * TALLEST) / bounds.height)
})

const boxStyle = computed(() => {
  const bounds = subject.value?.bounds
  if (!bounds) return undefined
  return {
    width: `${bounds.width * scale.value}px`,
    height: `${bounds.height * scale.value}px`
  }
})
const imageStyle = computed(() => {
  const now = subject.value
  if (!now) return undefined
  const [m00, m01, m02, m10, m11, m12] = now.matrix
  const x = m02 - now.bounds.x
  const y = m12 - now.bounds.y
  const matrix = [m00, m10, m01, m11, x, y].map((value) => value * scale.value)
  return {
    width: `${now.size.width}px`,
    height: `${now.size.height}px`,
    transform: `matrix(${matrix.join(', ')})`
  }
})

function shownAt(x: number, y: number) {
  const bounds = subject.value?.bounds ?? { x: 0, y: 0 }
  return { left: `${(x - bounds.x) * scale.value}px`, top: `${(y - bounds.y) * scale.value}px` }
}
const frameStyle = computed(() => ({
  ...shownAt(frame.value.x, frame.value.y),
  width: `${frame.value.width * scale.value}px`,
  height: `${frame.value.height * scale.value}px`
}))

const HANDLES = [
  { x: -1, y: -1, label: 'handleTopLeft', cursor: 'nwse-resize' },
  { x: 0, y: -1, label: 'handleTop', cursor: 'ns-resize' },
  { x: 1, y: -1, label: 'handleTopRight', cursor: 'nesw-resize' },
  { x: 1, y: 0, label: 'handleRight', cursor: 'ew-resize' },
  { x: 1, y: 1, label: 'handleBottomRight', cursor: 'nwse-resize' },
  { x: 0, y: 1, label: 'handleBottom', cursor: 'ns-resize' },
  { x: -1, y: 1, label: 'handleBottomLeft', cursor: 'nesw-resize' },
  { x: -1, y: 0, label: 'handleLeft', cursor: 'ew-resize' }
] as const satisfies readonly (CropHandle & { label: string; cursor: string })[]

function handleStyle(handle: (typeof HANDLES)[number]) {
  const { x, y, width, height } = frame.value
  return {
    ...shownAt(x + (width * (handle.x + 1)) / 2, y + (height * (handle.y + 1)) / 2),
    cursor: handle.cursor
  }
}

/** The drag under way: what is dragged, from where, and the frame as it was then. */
let drag: { pointer: number; x: number; y: number; from: Rect } | null = null

function startDrag(event: PointerEvent) {
  if (event.button !== 0 || drag || !(event.currentTarget instanceof HTMLElement)) return
  event.currentTarget.setPointerCapture(event.pointerId)
  drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, from: frame.value }
}
function onDrag(event: PointerEvent, handle: CropHandle | null) {
  if (!drag || event.pointerId !== drag.pointer || scale.value <= 0) return
  const delta = {
    x: (event.clientX - drag.x) / scale.value,
    y: (event.clientY - drag.y) / scale.value
  }
  if (handle) crop.resize(handle, delta, drag.from)
  else crop.move(delta, drag.from)
}
function endDrag(event: PointerEvent) {
  if (event.pointerId === drag?.pointer) drag = null
}

const LONG_STEP = 10
const ARROWS: Partial<Record<string, Vector>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 }
}
function onKey(event: KeyboardEvent, handle: CropHandle | null) {
  const arrow = ARROWS[event.key]
  if (!arrow) return
  event.preventDefault()
  const step = event.shiftKey ? LONG_STEP : 1
  const delta = { x: arrow.x * step, y: arrow.y * step }
  if (handle) crop.resize(handle, delta)
  else crop.move(delta)
}

const FIELDS = [
  { field: 'x', label: 'left' },
  { field: 'y', label: 'top' },
  { field: 'width', label: 'width' },
  { field: 'height', label: 'height' }
] as const satisfies readonly { field: keyof Rect; label: string }[]

/** A number of the frame as its field shows it. */
function fieldValue(field: keyof Rect): number {
  return Math.round((frame.value[field] - originOf(field)) * 100) / 100
}
/** Left and top are counted from the picture's own corner; sizes from nothing. */
function originOf(field: keyof Rect): number {
  const bounds = subject.value?.bounds
  return bounds && (field === 'x' || field === 'y') ? bounds[field] : 0
}
function setField(field: keyof Rect, value: number) {
  if (value !== fieldValue(field)) crop.type(field, value + originOf(field))
}

const frameHint = computed(() =>
  messages.value.cropAreaHint({
    x: Math.round(fieldValue('x')),
    y: Math.round(fieldValue('y')),
    width: Math.round(fieldValue('width')),
    height: Math.round(fieldValue('height'))
  })
)

function shapeLabel(option: CropShape): string {
  if (option === 'free') return messages.value.shapeFree
  if (option === 'original') return messages.value.shapeOriginal
  return option === '1:1' ? messages.value.shapeSquare : option
}
const shapes = computed(() => CROP_SHAPES.map((value) => ({ value, label: shapeLabel(value) })))
const chosenShape = computed({ get: () => shape.value, set: (next) => crop.setShape(next) })
</script>

<template>
  <AppFormDialog
    v-model:open="open"
    size="lg"
    :heading="messages.cropPicture"
    :description="messages.cropIntro"
    data-test-id="picture-crop-dialog"
    @submit="crop.apply"
  >
    <div :class="styles.cropRoom()">
      <div ref="room" class="flex min-w-0 flex-1 justify-center">
        <LeftToRight>
          <div :class="styles.cropBox()" :style="boxStyle" data-test-id="picture-crop-box">
            <div :class="styles.cropClip()">
              <img v-if="url" :src="url" alt="" :class="styles.cropImage()" :style="imageStyle" />
              <div :class="styles.cropShade()" :style="frameStyle" />
            </div>
            <button
              type="button"
              autofocus
              :aria-label="messages.cropArea"
              :aria-describedby="frameHintId"
              :class="styles.cropFrame()"
              :style="frameStyle"
              data-test-id="picture-crop-frame"
              @pointerdown="startDrag"
              @pointermove="onDrag($event, null)"
              @pointerup="endDrag"
              @pointercancel="endDrag"
              @keydown="onKey($event, null)"
            />
            <button
              v-for="handle in HANDLES"
              :key="handle.label"
              type="button"
              :aria-label="messages[handle.label]"
              :aria-describedby="frameHintId"
              :class="styles.cropHandle()"
              :style="handleStyle(handle)"
              v-test-id="`picture-crop-${handle.label}`"
              @pointerdown="startDrag"
              @pointermove="onDrag($event, handle)"
              @pointerup="endDrag"
              @pointercancel="endDrag"
              @keydown="onKey($event, handle)"
            >
              <span :class="styles.cropGrip()" />
            </button>
          </div>
        </LeftToRight>
      </div>
    </div>
    <span :id="frameHintId" role="status" class="sr-only">{{ frameHint }}</span>
    <div :class="styles.fields()">
      <label
        v-for="{ field, label } in FIELDS"
        :key="field"
        :class="styles.field()"
        @keydown.capture="tabOn"
      >
        <span aria-hidden="true">{{ messages[label] }}</span>
        <NumberField
          :model-value="fieldValue(field)"
          :min="field === 'x' || field === 'y' ? 0 : 1"
          :aria-label="messages[label]"
          :data-test-id="`picture-crop-field-${field}`"
          @update:model-value="(value: number) => setField(field, value)"
        />
      </label>
    </div>
    <div :class="styles.row()">
      <p v-if="subject?.lockedRatio" :class="styles.note()">{{ messages.cropFixed }}</p>
      <AppSelect
        v-else
        v-model="chosenShape"
        :label="messages.shape"
        :options="shapes"
        data-test-id="picture-crop-shape"
      />
      <AppButton variant="soft" data-test-id="picture-crop-all" @click="crop.showAll()">
        {{ messages.showAll }}
      </AppButton>
    </div>
    <div v-if="stretched" :class="styles.row()">
      <p :class="styles.note()">{{ messages.stretched }}</p>
      <AppButton variant="soft" data-test-id="picture-crop-unstretch" @click="crop.unstretch()">
        {{ messages.unstretch }}
      </AppButton>
    </div>
    <template #footer>
      <AppDialogCancel />
      <AppButton type="submit" variant="solid" color="primary" data-test-id="picture-crop-apply">
        {{ messages.apply }}
      </AppButton>
    </template>
  </AppFormDialog>
</template>
