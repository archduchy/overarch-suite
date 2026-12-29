<script setup lang="ts">
import { useEditor } from '@open-pencil/vue'
import { useBooleanOperationType } from '@open-pencil/vue/controls/appearance'
import { useEditorCommands } from '@open-pencil/vue/editor/commands'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useSimpleMode } from '@/app/editor/simple'
import BooleanOperationsControl from '@/components/properties/BooleanOperationsControl.vue'
import BooleanOperationTypeControl from '@/components/properties/BooleanOperationTypeControl.vue'
import InstanceSwapPicker from '@/components/properties/component-properties/swap/InstanceSwapPicker.vue'
import IconButton from '@/components/ui/button/IconButton.vue'

const { showBooleanOperations = false } = defineProps<{
  showBooleanOperations?: boolean
}>()

const { getCommand, runCommand } = useEditorCommands()
/** Masking and combining shapes are left to the menu and Ctrl+K in the simple editor. */
const simple = useSimpleMode()
const maskCommand = getCommand('selection.toggleMask')
const editor = useEditor()
// Figma shows one boolean menu: for boolean groups it changes their operation, so the menu that
// would combine them again, nesting by mistake, is left to the Object menu and shortcuts.
const { active: onlyBooleans } = useBooleanOperationType()
/** A selection of several instances swaps together; one swaps from its name in the header. */
const swappableIds = useSceneComputed(() => {
  const nodes = editor.getSelectedNodes()
  const all = nodes.length > 1 && nodes.every((node) => node.type === 'INSTANCE')
  return all ? nodes.map((node) => node.id) : []
})
</script>

<template>
  <div class="ms-auto flex items-center gap-1">
    <InstanceSwapPicker v-if="swappableIds.length" :instance-ids="swappableIds" />
    <IconButton
      v-if="!simple"
      :label="maskCommand.label"
      :disabled="!maskCommand.enabled.value"
      data-test-id="selection-toggle-mask"
      @click="runCommand('selection.toggleMask')"
    >
      <icon-lucide-shapes class="size-3.5" />
    </IconButton>
    <BooleanOperationTypeControl />
    <BooleanOperationsControl v-if="showBooleanOperations && !onlyBooleans && !simple" />
  </div>
</template>
