<script setup lang="ts">
import { ToolbarRoot, ToolbarSeparator } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { pictureMode } from '@/app/editor/picture-mode/state'
import { TOOL_GROUPS } from '@/app/editor/picture-mode/tools'
import paintingTheme from '@/theme/painting'
import toolbarTheme from '@/theme/toolbar'

import PictureModeColors from './PictureModeColors.vue'
import PictureModeToolGroup from './PictureModeToolGroup.vue'

const { mobile } = defineProps<{ mobile: boolean }>()
const messages = useMessages('painting')
const mode = pictureMode(useEditorStore())
const styles = computed(() => tv(toolbarTheme)({ side: 'bottom', align: 'center', mobile }))
const own = computed(() => tv(paintingTheme)({ mobile }))
</script>

<template>
  <!-- A press keeps the focus where it is, on the picture, so its keys go on working. -->
  <div
    data-canvas-obstacle
    data-side="bottom"
    data-align="center"
    data-orientation="horizontal"
    :class="styles.dock({ class: own.toolsDock() })"
    @mousedown.prevent
  >
    <ToolbarRoot
      orientation="horizontal"
      :aria-label="messages.tools"
      :class="styles.bar({ class: own.tools() })"
      data-test-id="picture-mode-tools"
    >
      <PictureModeToolGroup
        v-for="(group, index) in TOOL_GROUPS"
        :key="group.key"
        :mode="mode"
        :group="index"
        :mobile="mobile"
      />
      <ToolbarSeparator orientation="vertical" :class="styles.separator()" />
      <PictureModeColors :mobile="mobile" />
    </ToolbarRoot>
  </div>
</template>
