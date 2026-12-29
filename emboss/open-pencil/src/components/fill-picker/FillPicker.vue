<script setup lang="ts">
import { unrefElement } from '@vueuse/core'
import { omit } from 'es-toolkit'
import { PopoverContent, PopoverPortal, PopoverTrigger } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed, shallowRef, useTemplateRef } from 'vue'
import IconGrid from '~icons/lucide/grid-3x3'

import type { Fill } from '@open-pencil/scene-graph'
import { drawnImageHash } from '@open-pencil/scene-graph/images'
import {
  defaultMeshGradient,
  type MeshGradient,
  type MeshPaint
} from '@open-pencil/scene-graph/mesh'
import type { ShaderPaint, ShaderPreset } from '@open-pencil/scene-graph/shaders'
import { applySolidFillColor, type OkHCLControls } from '@open-pencil/vue/controls/color-model'
import { DEFAULT_SHADER_PRESET } from '@open-pencil/vue/controls/shader'
import { useMessages } from '@open-pencil/vue/i18n'
import { useRetainedPopup } from '@open-pencil/vue/lifecycle/retention'
import {
  panelPickerReference,
  pickerOutsideHandlers,
  usePickerGesture,
  type PickerKeepOpen,
  type PickerReference
} from '@open-pencil/vue/primitives/ColorPicker'
import { FillRoot, type FillActions, type FillCategory } from '@open-pencil/vue/primitives/Fill'

import {
  morePaintKinds,
  paintKind,
  shownPaintKinds,
  type PaintKind
} from '@/app/editor/simple/kinds'
import {
  drawnOpacity,
  okhclAtOpacity,
  paintColor,
  solidPaint,
  withPaintColor
} from '@/app/editor/simple/paint'
import { reveal } from '@/app/shell/reveal'
import ColorPickerPanel from '@/components/color-picker-panel/ColorPickerPanel.vue'
import ContrastChecker from '@/components/color-picker-panel/contrast/ContrastChecker.vue'
import { usePickerDrag } from '@/components/color-picker-panel/drag'
import { useEyedropperKeepOpen } from '@/components/color-picker-panel/eyedropper'
import GradientEditor from '@/components/fill-picker/GradientEditor.vue'
import ImageAdjustments from '@/components/fill-picker/ImageAdjustments.vue'
import ImageFillPicker from '@/components/fill-picker/ImageFillPicker.vue'
import MeshFillPicker from '@/components/fill-picker/mesh/MeshFillPicker.vue'
import PatternFillPicker from '@/components/fill-picker/pattern/PatternFillPicker.vue'
import type { ShaderTarget } from '@/components/fill-picker/shader/shader-edit'
import ShaderFillPicker from '@/components/fill-picker/shader/ShaderFillPicker.vue'
import VideoFillPicker from '@/components/fill-picker/VideoFillPicker.vue'
import SimpleColorPanel from '@/components/simple/SimpleColorPanel.vue'
import SimplePaintKinds from '@/components/simple/SimplePaintKinds.vue'
import SimplePickerMore from '@/components/simple/SimplePickerMore.vue'
import SimplePictureTools from '@/components/simple/SimplePictureTools.vue'
import { useChrome } from '@/components/ui/chrome/scope'
import { useInlineSide } from '@/components/ui/direction/inline-side'
import AppPopoverRoot from '@/components/ui/overlay/AppPopoverRoot.vue'
import { usePopoverUI } from '@/components/ui/overlay/popover'
import Tip from '@/components/ui/overlay/Tip.vue'
import FillSwatchTrigger from '@/components/ui/paint/FillSwatchTrigger.vue'
import fillPickerTheme from '@/theme/fill-picker'

import { useImageFill } from './useImageFill'

const startSide = useInlineSide('start')
const fillPicker = tv(fillPickerTheme)

function tabClass(active: boolean) {
  return fillPicker({ active }).tab()
}

const {
  fill,
  okhcl = null,
  swatchBackground,
  keepOpen,
  shader = null,
  shaderTarget = null,
  mesh = null,
  layerSize = null,
  simple = false,
  text = false
} = defineProps<{
  fill: Fill
  /** The shader the paint draws, when it is a shader's frame; the picker then edits the shader. */
  shader?: ShaderPaint | null
  /** Which paint of the selected layer it is, whose shader's handles the canvas shows. */
  shaderTarget?: ShaderTarget | null
  /** The mesh the paint draws, when it is a mesh's frame; the picker then edits the mesh. */
  mesh?: MeshPaint | null
  okhcl?: OkHCLControls | null
  swatchBackground?: string
  /** Names the trigger for a paint that is not a fill, such as a stroke. */
  label?: string
  /** Whether a press outside the picker should leave it open, such as on a gradient handle. */
  keepOpen?: PickerKeepOpen
  /** The one layer the paint is on, which an image crop starts by covering. */
  layerSize?: { width: number; height: number } | null
  /** The simple editor's picker: a few kinds of paint by name, and the rest behind More. */
  simple?: boolean
  /** Whether it fills texts, which the simple picker shows as opaque as they are drawn. */
  text?: boolean
}>()
/** The swatch of an image fill, or a video's still frame, covers it as Fill would. */
const image = useImageFill(() => drawnImageHash(fill))
const imageBackground = computed(() =>
  image.url.value ? `center / cover no-repeat url("${image.url.value}")` : undefined
)
const activeStop = defineModel<number>('activeStop')
/** The mesh point selected here and on the canvas. */
const meshPoint = defineModel<number | null>('meshPoint', { default: null })
/** Whether dragging a mesh handle on the canvas turns the one across its point with it. */
const meshMirror = defineModel<boolean>('meshMirror', { default: true })
const emit = defineEmits<{
  update: [fill: Fill]
  updateShader: [preset: ShaderPreset]
  updateMesh: [mesh: MeshGradient]
  openChange: [open: boolean]
  /** Ends the edit made so far as one undo step: a press's release, or a change with none held. */
  commit: []
  /** Puts back what the press being held has changed, on Escape or when the picker is put away. */
  cancel: []
}>()
const gesture = usePickerGesture({
  open: () => popupOpen.value,
  commit: () => emit('commit'),
  cancel: () => emit('cancel')
})
const { open: popupOpen, portalActive } = useRetainedPopup(
  undefined,
  () => onOpenChange(false),
  'picker'
)

const drag = usePickerDrag()
const trigger = useTemplateRef<InstanceType<typeof FillSwatchTrigger>>('trigger')
/** The picker lies beside the side panel it was opened from, over the canvas. */
const panel = shallowRef<PickerReference>()

/** A press still held when the picker closes is put back, whichever way it closes. */
function onOpenChange(open: boolean) {
  if (open) {
    drag.reset()
    panel.value = panelPickerReference(unrefElement(trigger) ?? undefined)
  } else gesture.abort()
  emit('openChange', open)
}

/** A shader or mesh paint is an image paint of its still frame, which the picker edits as such. */
const drawn = computed(() => shader !== null || mesh !== null)

/**
 * Leaving a shader or mesh for another paint type drops its frame, or the paint would still name
 * it, and a later Image tab would find the shader or mesh again.
 */
function update(next: Fill) {
  const left = drawn.value ? omit(next, ['imageHash']) : next
  gesture.change(() => emit('update', left))
}

/** From a shader or mesh, which is already an image paint, the Image tab starts an empty one. */
function toImage(toImageFill: () => void) {
  if (drawn.value) update(fill)
  else toImageFill()
}

/** An image or video arrives once its file is read, a step of its own even if a press is held by then. */
function updateImage(withImage: () => Fill) {
  gesture.step(() => emit('update', withImage()))
}

function updateShader(preset: ShaderPreset) {
  gesture.change(() => emit('updateShader', preset))
}

function updateMesh(next: MeshGradient) {
  gesture.change(() => emit('updateMesh', next))
}

/** OkHCL changes skip `update`, so they are routed through the press too. */
const pickerOkhcl = computed<OkHCLControls | null>(() =>
  okhcl
    ? {
        ...okhcl,
        updateOkHCL: (patch) => gesture.change(() => okhcl.updateOkHCL(patch))
      }
    : null
)

/** The simple picker opens on the paint's own kind; on the first, two kinds would look chosen. */
function focusPressedKind(event: Event) {
  if (!simple || !(event.target instanceof HTMLElement)) return
  const pressed = event.target.querySelector<HTMLElement>('[data-paint-kind][aria-pressed=true]')
  if (!pressed) return
  event.preventDefault()
  pressed.focus()
}

/** Set while the simple picker closes to make way for the Picture section, which gets the focus. */
let toPictureTools = false

function showPictureTools() {
  toPictureTools = true
  popupOpen.value = false
  onOpenChange(false)
}

function passFocus(event: Event) {
  if (!toPictureTools) return
  toPictureTools = false
  event.preventDefault()
  void reveal({ section: 'picture' })
}

/** What the paint is, by the simple picker's names. */
function kindOf(category: FillCategory): PaintKind {
  if (shader) return 'shader'
  return mesh ? 'mesh' : paintKind(category)
}

function toKind(kind: PaintKind, category: FillCategory, actions: FillActions) {
  if (kind === kindOf(category)) return
  if (kind === 'shader') updateShader(DEFAULT_SHADER_PRESET)
  else if (kind === 'mesh') updateMesh(defaultMeshGradient())
  else if (kind === 'picture') toImage(actions.toImage)
  else if (kind === 'color') update(solidPaint(fill))
  else if (kind === 'gradient') actions.toGradient()
  else if (kind === 'video') actions.toVideo()
  else actions.toPattern()
}

const chrome = useChrome()
const cls = usePopoverUI({
  content: 'max-h-(--reka-popover-content-available-height) w-60 overflow-y-auto p-0'
})
const panels = useMessages('panels')
const pickerMessages = useMessages('panels/pickers')

/** Dragging a gradient handle or sampling a color on the canvas leaves the picker open. */
const keepPickerOpen = useEyedropperKeepOpen(() => keepOpen)
const outside = pickerOutsideHandlers(() => keepPickerOpen)
</script>

<template>
  <FillRoot :fill="fill" @update="update" v-slot="root">
    <AppPopoverRoot v-model:open="popupOpen" overlay-kind="picker" @update:open="onOpenChange">
      <PopoverTrigger as-child>
        <FillSwatchTrigger
          ref="trigger"
          :fill="fill"
          :label="label ?? panels.fill"
          :background="swatchBackground ?? imageBackground"
          data-test-id="fill-picker-swatch"
        />
      </PopoverTrigger>

      <PopoverPortal v-if="portalActive">
        <!-- Top-aligned, so switching paint types changes only its bottom, as in Figma; the
             collision shift moves it only to stay in the window. -->
        <PopoverContent
          v-bind="chrome"
          :class="cls.content"
          :side-offset="4"
          :side="startSide"
          align="start"
          :reference="panel"
          :style="drag.style.value"
          data-picker-content
          @open-auto-focus="focusPressedKind"
          @close-auto-focus="passFocus"
          @pointer-down-outside="outside.onPointerDownOutside"
          @focus-outside="outside.onFocusOutside"
        >
          <!-- As in Figma: the paint types, a divider, then the type's controls inset 16 px. -->
          <!-- The empty part of the type row drags the picker. -->
          <div
            v-if="simple"
            class="cursor-move touch-none border-b border-border p-2"
            data-test-id="fill-picker-drag"
            @pointerdown="drag.onPointerDown"
          >
            <SimplePaintKinds
              :kinds="shownPaintKinds(kindOf(root.category))"
              :current="kindOf(root.category)"
              follow-focus
              @choose="toKind($event, root.category, root.actions)"
            />
          </div>
          <div
            v-else
            class="flex cursor-move touch-none items-center gap-0.5 border-b border-border p-2"
            data-test-id="fill-picker-drag"
            @pointerdown="drag.onPointerDown"
          >
            <Tip :label="panels.solid">
              <button
                :data-active="root.category === 'SOLID' || undefined"
                :class="tabClass(root.category === 'SOLID')"
                :aria-label="panels.solid"
                data-test-id="fill-picker-tab-solid"
                @click="root.actions.toSolid"
              >
                <icon-lucide-square class="size-3.5" />
              </button>
            </Tip>
            <Tip :label="panels.gradient">
              <button
                :data-active="root.category === 'GRADIENT' || undefined"
                :class="tabClass(root.category === 'GRADIENT')"
                :aria-label="panels.gradient"
                data-test-id="fill-picker-tab-gradient"
                @click="root.actions.toGradient"
              >
                <icon-lucide-opacity class="size-3.5" />
              </button>
            </Tip>
            <Tip :label="panels.image">
              <button
                :data-active="(root.category === 'IMAGE' && !drawn) || undefined"
                :class="tabClass(root.category === 'IMAGE' && !drawn)"
                :aria-label="panels.image"
                data-test-id="fill-picker-tab-image"
                @click="toImage(root.actions.toImage)"
              >
                <icon-lucide-image class="size-3.5" />
              </button>
            </Tip>
            <Tip :label="pickerMessages.video">
              <button
                :data-active="root.category === 'VIDEO' || undefined"
                :class="tabClass(root.category === 'VIDEO')"
                :aria-label="pickerMessages.video"
                data-test-id="fill-picker-tab-video"
                @click="root.actions.toVideo"
              >
                <icon-lucide-video class="size-3.5" />
              </button>
            </Tip>
            <Tip :label="panels.pattern">
              <button
                :data-active="root.category === 'PATTERN' || undefined"
                :class="tabClass(root.category === 'PATTERN')"
                :aria-label="panels.pattern"
                data-test-id="fill-picker-tab-pattern"
                @click="root.actions.toPattern"
              >
                <icon-lucide-grip class="size-3.5" />
              </button>
            </Tip>
            <Tip :label="panels.shader">
              <button
                :data-active="shader !== null || undefined"
                :class="tabClass(shader !== null)"
                :aria-label="panels.shader"
                data-test-id="fill-picker-tab-shader"
                @click="shader || updateShader(DEFAULT_SHADER_PRESET)"
              >
                <icon-lucide-sparkles class="size-3.5" />
              </button>
            </Tip>
            <Tip :label="panels.mesh">
              <button
                :data-active="mesh !== null || undefined"
                :class="tabClass(mesh !== null)"
                :aria-label="panels.mesh"
                data-test-id="fill-picker-tab-mesh"
                @click="mesh || updateMesh(defaultMeshGradient())"
              >
                <IconGrid class="size-3.5" />
              </button>
            </Tip>
          </div>

          <div class="p-4">
            <SimpleColorPanel
              v-if="simple && root.category === 'SOLID'"
              :color="paintColor(root.fill, text)"
              :okhcl="okhclAtOpacity(pickerOkhcl, drawnOpacity(root.fill, text), text)"
              bindable
              @update="update(withPaintColor(root.fill, $event, text))"
            >
              <template #more>
                <ContrastChecker
                  v-if="shaderTarget?.list === 'fills'"
                  :color="root.fill.color"
                  :opacity="root.fill.opacity"
                />
                <SimplePaintKinds
                  :kinds="morePaintKinds('color')"
                  current="color"
                  @choose="toKind($event, root.category, root.actions)"
                />
              </template>
            </SimpleColorPanel>
            <ColorPickerPanel
              v-else-if="root.category === 'SOLID'"
              :color="root.fill.color"
              :okhcl="pickerOkhcl"
              eyedropper
              bindable
              @update="update(applySolidFillColor(root.fill, $event))"
            >
              <ContrastChecker
                v-if="shaderTarget?.list === 'fills'"
                :color="root.fill.color"
                :opacity="root.fill.opacity"
              />
            </ColorPickerPanel>

            <GradientEditor
              v-if="root.category === 'GRADIENT'"
              v-model:active-stop="activeStop"
              :fill="root.fill"
              @update="update"
            />

            <MeshFillPicker
              v-if="mesh"
              v-model:point="meshPoint"
              v-model:mirror="meshMirror"
              :mesh="mesh.mesh"
              @update="updateMesh"
            />

            <ShaderFillPicker
              v-else-if="shader"
              :preset="shader.preset"
              :preview="image.url.value"
              :target="shaderTarget"
              @update="updateShader"
            />

            <PatternFillPicker
              v-else-if="root.category === 'PATTERN'"
              :fill="root.fill"
              @update="update"
            />

            <ImageFillPicker
              v-else-if="root.category === 'IMAGE'"
              :fill="root.fill"
              :layer-size="layerSize"
              @update="update"
              @image="updateImage"
            >
              <template v-if="simple" #look>
                <SimplePictureTools :image-hash="root.fill.imageHash" @leave="showPictureTools">
                  <ImageAdjustments :fill="root.fill" @update="update" />
                </SimplePictureTools>
              </template>
            </ImageFillPicker>

            <VideoFillPicker
              v-else-if="root.category === 'VIDEO'"
              :fill="root.fill"
              :layer-size="layerSize"
              @update="update"
              @video="updateImage"
            />

            <SimplePickerMore v-if="simple && root.category !== 'SOLID'">
              <SimplePaintKinds
                :kinds="morePaintKinds(kindOf(root.category))"
                :current="kindOf(root.category)"
                @choose="toKind($event, root.category, root.actions)"
              />
            </SimplePickerMore>
          </div>
        </PopoverContent>
      </PopoverPortal>
    </AppPopoverRoot>
  </FillRoot>
</template>
