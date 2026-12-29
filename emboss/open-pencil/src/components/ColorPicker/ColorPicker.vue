<script setup lang="ts">
import type { VNode } from 'vue'

import type { Color } from '@open-pencil/scene-graph/primitives'
import type { OkHCLControls } from '@open-pencil/vue/controls/color-model'
import { useMessages } from '@open-pencil/vue/i18n'
import { ColorPickerRoot, type PickerCancelCause } from '@open-pencil/vue/primitives/ColorPicker'

import { useSimpleMode } from '@/app/editor/simple'
import ColorPickerPanel from '@/components/color-picker-panel/ColorPickerPanel.vue'
import { usePickerDrag } from '@/components/color-picker-panel/drag'
import { useEyedropperKeepOpen } from '@/components/color-picker-panel/eyedropper'
import SimpleColorPanel from '@/components/simple/SimpleColorPanel.vue'
import { usePopoverUI } from '@/components/ui/overlay/popover'
import FillSwatchTrigger from '@/components/ui/paint/FillSwatchTrigger.vue'
import { solidFill } from '@/components/ui/paint/swatch-trigger'

const pickerMessages = useMessages('panels/pickers')
const {
  color,
  okhcl = null,
  eyedropper = true,
  escapeReverts = false
} = defineProps<{
  color: Color
  okhcl?: OkHCLControls | null
  /** Offers sampling the canvas; off where no document color is edited, as in Settings. */
  eyedropper?: boolean
  /** Escape puts back the colour the picker opened with, for a colour with no undo history. */
  escapeReverts?: boolean
}>()
defineSlots<{
  trigger?(props: { style: { background: string } }): VNode[]
}>()
const emit = defineEmits<{
  update: [color: Color]
  openChange: [open: boolean]
  /** Ends the edit made so far as one undo step, as `ColorPickerRoot` reports it. */
  commit: []
  /** As `ColorPickerRoot` reports it: a press put back, or Escape with `escapeReverts`. */
  cancel: [cause: PickerCancelCause]
}>()
const cls = usePopoverUI({ content: 'w-60 p-4' })
// Settings has no document behind it to sample, nor always an editor to sample with.
const keepOpen = eyedropper ? useEyedropperKeepOpen() : undefined
const simple = eyedropper ? useSimpleMode() : undefined
const drag = usePickerDrag()
function onOpenChange(open: boolean) {
  if (open) drag.reset()
  emit('openChange', open)
}
</script>

<template>
  <ColorPickerRoot
    :color="color"
    :label="pickerMessages.editColor"
    :keep-open="keepOpen"
    :escape-reverts="escapeReverts"
    :ui="{ content: cls.content }"
    :content-style="drag.style.value"
    @update="emit('update', $event)"
    @open-change="onOpenChange"
    @commit="emit('commit')"
    @cancel="emit('cancel', $event)"
  >
    <!-- The same swatch a fill row shows, so a colour's preview reads alike in every field. -->
    <template #trigger="trigger">
      <slot name="trigger" v-bind="trigger">
        <FillSwatchTrigger :fill="solidFill(color)" :label="pickerMessages.editColor" />
      </slot>
    </template>
    <template #default="{ color: currentColor, update }">
      <!-- Dragging the title moves the picker, as in Figma. -->
      <div
        class="-mx-4 -mt-4 mb-3 flex h-9 cursor-move touch-none items-center border-b border-border px-4 text-2xs font-semibold text-surface select-none"
        data-test-id="color-picker-drag"
        @pointerdown="drag.onPointerDown"
      >
        {{ pickerMessages.editColor }}
      </div>
      <SimpleColorPanel v-if="simple" :color="currentColor" :okhcl="okhcl" @update="update" />
      <ColorPickerPanel
        v-else
        :color="currentColor"
        :okhcl="okhcl"
        :eyedropper="eyedropper"
        @update="update"
      />
    </template>
  </ColorPickerRoot>
</template>
