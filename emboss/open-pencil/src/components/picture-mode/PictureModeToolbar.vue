<script setup lang="ts">
import { ToolbarRoot, ToolbarSeparator } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { pictureMode } from '@/app/editor/picture-mode/state'
import { TOOL_CLUSTERS, TOOL_GROUPS } from '@/app/editor/picture-mode/tools'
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
      <div
        v-for="cluster in TOOL_CLUSTERS"
        :key="cluster[0]"
        :class="own.toolCluster()"
        data-test-id="picture-tool-cluster"
      >
        <PictureModeToolGroup
          v-for="group in cluster"
          :key="TOOL_GROUPS[group].key"
          :mode="mode"
          :group="group"
          :mobile="mobile"
        />
      </div>
      <div :class="own.toolCluster()" data-test-id="picture-tool-cluster">
        <ToolbarSeparator
          orientation="vertical"
          :class="styles.separator({ class: own.toolsApart() })"
        />
        <PictureModeColors :mobile="mobile" />
      </div>
    </ToolbarRoot>
  </div>
</template>
