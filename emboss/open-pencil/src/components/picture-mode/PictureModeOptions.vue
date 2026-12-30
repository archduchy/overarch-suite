<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { leavePicture } from '@/app/editor/picture-mode/open'
import { pictureMode } from '@/app/editor/picture-mode/state'
import { isPaintingTool, isSelectingTool } from '@/app/editor/picture-mode/tools'
import AppButton from '@/components/ui/button/AppButton.vue'
import paintingTheme from '@/theme/painting'

import PictureModeActions from './PictureModeActions.vue'
import PictureModeFillOptions from './PictureModeFillOptions.vue'
import PictureModePaintOptions from './PictureModePaintOptions.vue'
import PictureModeSelectOptions from './PictureModeSelectOptions.vue'
import PictureModeTransformOptions from './PictureModeTransformOptions.vue'
import PictureModeViewOptions from './PictureModeViewOptions.vue'

/** What the tool in use can be set to, what can be done with the selection, and the way out. */
const { mobile } = defineProps<{ mobile: boolean }>()
const store = useEditorStore()
const mode = pictureMode(store)
const messages = useMessages('painting')
const styles = computed(() => tv(paintingTheme)({ mobile }))
</script>

<template>
  <div :class="styles.optionsDock()">
    <div
      data-canvas-obstacle
      data-side="top"
      role="group"
      :aria-label="messages.options"
      :aria-busy="mode.working > 0"
      :class="styles.options()"
      data-test-id="picture-mode-options"
    >
      <PictureModeTransformOptions
        v-if="mode.transform"
        :mode="mode"
        :transform="mode.transform"
        :class="styles.choices()"
      />
      <div v-else :class="styles.choices()">
        <span :class="styles.toolName()">{{ messages[mode.tool] }}</span>
        <PictureModePaintOptions v-if="isPaintingTool(mode.tool)" :tool="mode.tool" />
        <PictureModeSelectOptions v-else-if="isSelectingTool(mode.tool)" :tool="mode.tool" />
        <PictureModeFillOptions
          v-else-if="mode.tool === 'bucket' || mode.tool === 'gradient'"
          :tool="mode.tool"
        />
        <PictureModeViewOptions v-else-if="mode.tool === 'zoom' || mode.tool === 'hand'" />
        <span :class="styles.separator()" />
        <PictureModeActions :mode="mode" />
      </div>
      <icon-lucide-loader-circle
        v-if="mode.working > 0"
        aria-hidden="true"
        :class="styles.spinner()"
      />
      <AppButton
        size="xs"
        variant="solid"
        color="primary"
        data-test-id="picture-mode-done"
        @click="leavePicture(store)"
      >
        {{ messages.done }}
      </AppButton>
    </div>
  </div>
</template>
