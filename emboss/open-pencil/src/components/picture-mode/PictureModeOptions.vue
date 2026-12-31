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
import PictureModeBusy from './PictureModeBusy.vue'
import PictureModeEdgeOptions from './PictureModeEdgeOptions.vue'
import PictureModeFillOptions from './PictureModeFillOptions.vue'
import PictureModeLineOptions from './PictureModeLineOptions.vue'
import PictureModeMask from './PictureModeMask.vue'
import PictureModePaintOptions from './PictureModePaintOptions.vue'
import PictureModePart from './PictureModePart.vue'
import PictureModeQuickOptions from './PictureModeQuickOptions.vue'
import PictureModeSelectOptions from './PictureModeSelectOptions.vue'
import PictureModeTransformOptions from './PictureModeTransformOptions.vue'
import PictureModeViewOptions from './PictureModeViewOptions.vue'

/** What the tool in use can be set to, what can be done with the selection, and the way out. */
const { mobile } = defineProps<{ mobile: boolean }>()
const store = useEditorStore()
const mode = pictureMode(store)
const messages = useMessages('painting')
const styles = computed(() => tv(paintingTheme)({ mobile }))
/** Undefined and not false: `inert` is there or it isn't. */
const isBusy = computed(() => mode.busy !== null || undefined)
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
      <PictureModeLineOptions
        v-if="mode.lines"
        :mode="mode"
        :lines="mode.lines"
        :inert="isBusy"
        :class="styles.choices()"
      />
      <PictureModeEdgeOptions
        v-else-if="mode.refine"
        :mode="mode"
        :refine="mode.refine"
        :inert="isBusy"
        :class="styles.choices()"
      />
      <PictureModeTransformOptions
        v-else-if="mode.transform"
        :mode="mode"
        :transform="mode.transform"
        :inert="isBusy"
        :class="styles.choices()"
      />
      <div v-else :inert="isBusy" :class="styles.choices()">
        <span :class="styles.toolName()">{{ messages[mode.tool] }}</span>
        <PictureModePaintOptions v-if="isPaintingTool(mode.tool)" :tool="mode.tool" />
        <PictureModeQuickOptions v-else-if="mode.tool === 'quick'" />
        <PictureModeSelectOptions v-else-if="isSelectingTool(mode.tool)" :tool="mode.tool" />
        <PictureModeFillOptions
          v-else-if="mode.tool === 'bucket' || mode.tool === 'gradient'"
          :tool="mode.tool"
        />
        <PictureModeViewOptions v-else-if="mode.tool === 'zoom' || mode.tool === 'hand'" />
        <div :class="styles.group()">
          <span :class="styles.apart()" />
          <PictureModePart :mode="mode" />
          <PictureModeMask :mode="mode" />
          <PictureModeActions :mode="mode" />
        </div>
      </div>
      <div :class="styles.end()">
        <PictureModeBusy v-if="mode.busy" :busy="mode.busy" :class="styles.busy()" />
        <icon-lucide-loader-circle
          v-else-if="mode.working > 0"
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
  </div>
</template>
