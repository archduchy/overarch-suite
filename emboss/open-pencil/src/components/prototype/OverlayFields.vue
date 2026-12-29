<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, useId } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  OVERLAY_BACKGROUND,
  OVERLAY_POSITIONS,
  overlaySettings,
  type PrototypeLink
} from '@open-pencil/scene-graph/prototype'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { usePrototypeLabels } from '@/app/editor/prototype/labels'
import NumberField from '@/components/inputs/NumberField.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import AppCheckbox from '@/components/ui/toggle/AppCheckbox.vue'
import panelTheme from '@/theme/prototype/panel'

/**
 * How the frame a link opens shows over the screen. The frame holds these, so every link that
 * opens it shows it the same way, as in Figma; only a manual position's offset is the link's.
 */
const { target, link } = defineProps<{ target: SceneNode; link: PrototypeLink }>()
const emit = defineEmits<{ change: [link: PrototypeLink] }>()
const store = useEditorStore()
const { messages, positions } = usePrototypeLabels()
const ui = tv(panelTheme)()
const id = useId()

// The graph's nodes are not reactive, so the frame's settings are read again on every change.
const settings = useSceneComputed(() => overlaySettings(target))
const options = computed(() =>
  OVERLAY_POSITIONS.map((value) => ({ value, label: positions.value[value] }))
)
const position = computed({
  get: () => settings.value.position,
  set: (next) => store.setOverlaySettings([target.id], { position: next })
})
const offset = computed(() => link.overlayOffset ?? { x: 0, y: 0 })
</script>

<template>
  <PanelFieldGroup :label="messages.overlay">
    <AppSelect
      v-model="position"
      :label="messages.position"
      :options="options"
      data-property="overlay-position"
    />
  </PanelFieldGroup>
  <div v-if="position === 'MANUAL'" class="grid grid-cols-2 gap-1.5">
    <NumberField
      icon="X"
      :model-value="offset.x"
      :aria-label="messages.offsetX"
      data-property="overlay-offset-x"
      @commit="emit('change', { ...link, overlayOffset: { ...offset, x: $event } })"
    />
    <NumberField
      icon="Y"
      :model-value="offset.y"
      :aria-label="messages.offsetY"
      data-property="overlay-offset-y"
      @commit="emit('change', { ...link, overlayOffset: { ...offset, y: $event } })"
    />
  </div>
  <label :class="ui.option()">
    <AppCheckbox
      :model-value="settings.closeOnClickOutside"
      :ariaLabelledby="`${id}-close`"
      data-property="overlay-close-outside"
      @update:model-value="store.setOverlaySettings([target.id], { closeOnClickOutside: $event })"
    />
    <span :id="`${id}-close`">{{ messages.closeOutside }}</span>
  </label>
  <label :class="ui.option()">
    <AppCheckbox
      :model-value="settings.background !== null"
      :ariaLabelledby="`${id}-background`"
      data-property="overlay-background"
      @update:model-value="
        store.setOverlaySettings([target.id], {
          background: $event ? { ...OVERLAY_BACKGROUND } : null
        })
      "
    />
    <span :id="`${id}-background`">{{ messages.overlayBackground }}</span>
  </label>
</template>
