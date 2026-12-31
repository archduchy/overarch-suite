<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import type { BlendMode } from '@open-pencil/scene-graph'
import { useMessages } from '@open-pencil/vue/i18n'

import { LARGEST_BRUSH, pictureSettings } from '@/app/editor/picture-mode/settings'
import type { PaintingTool } from '@/app/editor/picture-mode/tools'
import { useBlendModeGroups } from '@/components/blend-mode/groups'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import paintingTheme from '@/theme/painting'

import PictureModeMore from './PictureModeMore.vue'
import PictureModeNumber from './PictureModeNumber.vue'
import PictureModeSwitch from './PictureModeSwitch.vue'

/** Brush, pencil and eraser. */
const { tool } = defineProps<{ tool: PaintingTool }>()
const messages = useMessages('painting')
const styles = tv(paintingTheme)()
const settings = computed(() => pictureSettings[tool])
const blendGroups = useBlendModeGroups()
const blend = computed<BlendMode>({
  get: () => settings.value.blend,
  set(mode) {
    // The list offers no pass-through, which only a group of layers can have.
    if (mode !== 'PASS_THROUGH') settings.value.blend = mode
  }
})
</script>

<template>
  <div :class="styles.group()">
    <PictureModeNumber
      v-model="settings.size"
      :label="messages.size"
      :min="1"
      :max="LARGEST_BRUSH"
      :class="styles.number()"
      data-test-id="picture-option-size"
    />
    <PictureModeNumber
      v-if="tool !== 'pencil'"
      v-model="settings.hardness"
      share
      :label="messages.hardness"
      :class="styles.number()"
      data-test-id="picture-option-hardness"
    />
  </div>
  <div :class="styles.group()">
    <PictureModeNumber
      v-model="settings.opacity"
      share
      :label="messages.opacity"
      :class="styles.number()"
      data-test-id="picture-option-opacity"
    />
    <PictureModeMore>
      <PictureModeNumber
        v-if="tool !== 'pencil'"
        v-model="settings.flow"
        share
        :min="1"
        :label="messages.flow"
        data-test-id="picture-option-flow"
      />
      <PictureModeNumber
        v-model="settings.smoothing"
        share
        :label="messages.smoothing"
        data-test-id="picture-option-smoothing"
      />
      <div v-if="tool !== 'eraser'" :class="styles.row()">
        <span aria-hidden="true">{{ messages.blend }}</span>
        <AppSelect
          v-model="blend"
          :label="messages.blend"
          :groups="blendGroups"
          :ui="{ trigger: styles.select() }"
          data-test-id="picture-option-blend"
        />
      </div>
      <PictureModeSwitch v-model="settings.pressureSize" :label="messages.pressureSize" />
      <PictureModeSwitch v-model="settings.pressureOpacity" :label="messages.pressureOpacity" />
      <PictureModeSwitch
        v-if="tool !== 'eraser'"
        v-model="settings.lockAlpha"
        :label="messages.lockAlpha"
        data-test-id="picture-option-lock-alpha"
      />
    </PictureModeMore>
  </div>
</template>
