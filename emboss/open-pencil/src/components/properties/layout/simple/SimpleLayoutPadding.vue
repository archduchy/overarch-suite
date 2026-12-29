<script setup lang="ts">
import { computed } from 'vue'

import { panelNumber } from '@open-pencil/core/geometry'
import { useMessages } from '@open-pencil/vue/i18n'
import { useLayoutControlsContext } from '@open-pencil/vue/primitives/LayoutControls'

import VariableNumberField from '@/components/properties/VariableNumberField.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelGrid from '@/components/ui/panel/PanelGrid.vue'

/** The space around an auto layout's layers: one number, or as many as it uses. */
const { fields } = defineProps<{ fields: 'one' | 'two' | 'four' }>()

const ctx = useLayoutControlsContext()
const messages = useMessages('simple')
const edges = computed(
  () =>
    [
      { prop: 'paddingTop', label: messages.value.top },
      { prop: 'paddingRight', label: messages.value.right },
      { prop: 'paddingBottom', label: messages.value.bottom },
      { prop: 'paddingLeft', label: messages.value.left }
    ] as const
)

/** Both pairs share one preview, so a drag over all four edges is one undo step. */
function setAll(value: number) {
  ctx.setHorizontalPadding(value)
  ctx.setVerticalPadding(value)
}
</script>

<template>
  <PanelFieldGroup v-if="fields === 'one'" :label="messages.spaceAround">
    <VariableNumberField
      :round="panelNumber"
      data-test-id="simple-space-around"
      :aria-label="messages.spaceAround"
      :model-value="panelNumber(ctx.node.paddingTop)"
      :min="0"
      :node-id="ctx.node.id"
      binding-path="paddingTop"
      :binding-paths="['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']"
      @update:model-value="setAll"
      @commit="ctx.commitHorizontalPadding"
      @cancel="ctx.cancelPreview"
    />
  </PanelFieldGroup>
  <PanelFieldGroup v-else :label="messages.spaceAround">
    <PanelGrid v-if="fields === 'two'" :columns="1" dir="ltr">
      <VariableNumberField
        :round="panelNumber"
        data-test-id="simple-space-sides"
        :icon="messages.spaceSides"
        :aria-label="messages.spaceSides"
        :model-value="panelNumber(ctx.node.paddingLeft)"
        :min="0"
        :node-id="ctx.node.id"
        binding-path="paddingLeft"
        :binding-paths="['paddingLeft', 'paddingRight']"
        @update:model-value="ctx.setHorizontalPadding"
        @commit="ctx.commitHorizontalPadding"
        @cancel="ctx.cancelPreview"
      />
      <VariableNumberField
        :round="panelNumber"
        data-test-id="simple-space-top-bottom"
        :icon="messages.spaceTopBottom"
        :aria-label="messages.spaceTopBottom"
        :model-value="panelNumber(ctx.node.paddingTop)"
        :min="0"
        :node-id="ctx.node.id"
        binding-path="paddingTop"
        :binding-paths="['paddingTop', 'paddingBottom']"
        @update:model-value="ctx.setVerticalPadding"
        @commit="ctx.commitVerticalPadding"
        @cancel="ctx.cancelPreview"
      />
    </PanelGrid>
    <PanelGrid v-else :columns="2" dir="ltr">
      <VariableNumberField
        v-for="edge in edges"
        :key="edge.prop"
        :round="panelNumber"
        :icon="edge.label"
        :aria-label="edge.label"
        :model-value="panelNumber(ctx.node[edge.prop])"
        :min="0"
        :node-id="ctx.node.id"
        :binding-path="edge.prop"
        @update:model-value="ctx.updateProp(edge.prop, $event)"
        @commit="(value: number, previous: number) => ctx.commitProp(edge.prop, value, previous)"
        @cancel="ctx.cancelPreview"
      />
    </PanelGrid>
  </PanelFieldGroup>
</template>
