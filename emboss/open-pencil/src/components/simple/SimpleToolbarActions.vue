<script setup lang="ts">
import { ToolbarButton, ToolbarSeparator } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { useEditorCommands } from '@open-pencil/vue/editor/commands'
import { useMessages } from '@open-pencil/vue/i18n'
import { toolbarPopupSide } from '@open-pencil/vue/primitives/Toolbar'
import type { ToolbarSide } from '@open-pencil/vue/primitives/Toolbar'

import { pickPictures } from '@/app/document/io/pictures'
import { toolTip } from '@/app/editor/toolbar/shortcuts'
import { appMenuShortcutLabel } from '@/app/shell/menu/shortcut'
import Tip from '@/components/ui/overlay/Tip.vue'
import toolbarTheme from '@/theme/toolbar'

/** What the simple toolbar has after its tools: adding a picture, and undo and redo. */
const { side, words = false } = defineProps<{
  /** The canvas edge the toolbar is docked to. */
  side: ToolbarSide
  /** Whether buttons say what they do beside their icon, where the window is wide enough. */
  words?: boolean
}>()

const messages = useMessages('simple')
const { getCommand, canEditLayers } = useEditorCommands()
const undo = getCommand('edit.undo')
const redo = getCommand('edit.redo')
const toolbar = tv(toolbarTheme)
const styles = computed(() => toolbar({ side, words }))
const icons = toolbar()
const popupSide = computed(() => toolbarPopupSide(side))
</script>

<template>
  <Tip :side="popupSide" :label="messages.addPicture">
    <ToolbarButton
      data-test-id="simple-toolbar-picture"
      :aria-label="messages.addPicture"
      :disabled="!canEditLayers"
      :class="styles.button()"
      @click="pickPictures"
    >
      <icon-lucide-image :class="styles.icon()" />
      <span v-if="words" :class="styles.word()">{{ messages.picture }}</span>
    </ToolbarButton>
  </Tip>
  <ToolbarSeparator :class="styles.separator()" />
  <Tip :side="popupSide" :label="toolTip(undo.label, appMenuShortcutLabel('edit.undo') ?? '')">
    <ToolbarButton
      data-test-id="simple-toolbar-undo"
      :aria-label="undo.label"
      :disabled="!undo.enabled.value"
      :class="icons.button()"
      @click="undo.run()"
    >
      <icon-lucide-undo-2 :class="icons.icon()" />
    </ToolbarButton>
  </Tip>
  <Tip :side="popupSide" :label="toolTip(redo.label, appMenuShortcutLabel('edit.redo') ?? '')">
    <ToolbarButton
      data-test-id="simple-toolbar-redo"
      :aria-label="redo.label"
      :disabled="!redo.enabled.value"
      :class="icons.button()"
      @click="redo.run()"
    >
      <icon-lucide-redo-2 :class="icons.icon()" />
    </ToolbarButton>
  </Tip>
</template>
