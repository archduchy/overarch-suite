<script setup lang="ts">
import { computed } from 'vue'

import { useSelectionLayout } from '@open-pencil/vue/controls/selection-layout'
import { useEditorCommands } from '@open-pencil/vue/editor/commands'
import { useMessages } from '@open-pencil/vue/i18n'
import { PositionControlsRoot } from '@open-pencil/vue/primitives/PositionControls'

import { useSimpleSection } from '@/app/editor/simple'
import NumberField from '@/components/inputs/NumberField.vue'
import ClipContentControl from '@/components/properties/layout/ClipContentControl.vue'
import LayoutFlowControl from '@/components/properties/layout/LayoutFlowControl.vue'
import SimpleLayoutDirection from '@/components/properties/layout/simple/SimpleLayoutDirection.vue'
import TextResizingControl from '@/components/properties/layout/TextResizingControl.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import Tip from '@/components/ui/overlay/Tip.vue'
import PanelGrid from '@/components/ui/panel/PanelGrid.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'

/**
 * Layout of several selected layers, as in Figma: flow when all can hold an auto layout, resizing
 * for the text among them, their sizes, the spacing of a row or column, and clip content for
 * those that can clip.
 */
const layout = useSelectionLayout()
const { getCommand } = useEditorCommands()
const wrapInAutoLayout = getCommand('selection.wrapInAutoLayout')
const panels = useMessages('panels')
const messages = useMessages('simple')
// The simple editor has the sizes beside the position.
const { short, extra } = useSimpleSection('layout')
const usesGrid = computed(() => layout.nodes.value.some((node) => node.layoutMode === 'GRID'))
const clips = computed(() => layout.clipsContent.value !== false)
const spacingName = computed(() =>
  short.value ? messages.value.spaceBetweenThese : panels.value.spacing
)
</script>

<template>
  <PanelSection
    section="layout"
    :label="short ? messages.layersInside : panels.layout"
    data-test-id="selection-layout"
  >
    <template v-if="!short" #actions>
      <IconButton
        :label="wrapInAutoLayout.label"
        size="xs"
        :disabled="!wrapInAutoLayout.enabled.value"
        @click="wrapInAutoLayout.run()"
      >
        <icon-lucide-layout-panel-top class="size-3.5" />
      </IconButton>
    </template>

    <template v-if="layout.layoutMode.value !== undefined">
      <SimpleLayoutDirection v-if="short" class="mb-2" :grid="extra('grid', usesGrid)" />
      <LayoutFlowControl v-else class="mb-2" />
    </template>
    <TextResizingControl v-if="layout.textResize.value !== undefined" />
    <div v-if="!short" class="mt-2 mb-1 text-2xs text-muted">{{ panels.dimensions }}</div>

    <PositionControlsRoot v-if="!short" v-slot="{ wValue, hValue, placeable, actions }">
      <PanelGrid :columns="2">
        <Tip :label="panels.width">
          <NumberField
            icon="W"
            data-property="width"
            :disabled="!placeable"
            :aria-label="panels.width"
            :model-value="wValue"
            :min="1"
            @update:model-value="actions.updateProp('width', $event)"
            @commit="(v: number, p: number) => actions.commitProp('width', v, p)"
            @cancel="actions.cancelProp('width')"
          />
        </Tip>
        <Tip :label="panels.height">
          <NumberField
            icon="H"
            data-property="height"
            :disabled="!placeable"
            :aria-label="panels.height"
            :model-value="hValue"
            :min="1"
            @update:model-value="actions.updateProp('height', $event)"
            @commit="(v: number, p: number) => actions.commitProp('height', v, p)"
            @cancel="actions.cancelProp('height')"
          />
        </Tip>
      </PanelGrid>
    </PositionControlsRoot>

    <template v-if="layout.spacingAxis.value">
      <div class="mt-2 mb-1 text-2xs text-muted">{{ spacingName }}</div>
      <PanelGrid :columns="2">
        <Tip :label="spacingName">
          <NumberField
            data-property="selection-spacing"
            :aria-label="spacingName"
            :model-value="layout.spacing.value"
            @update:model-value="layout.setSpacing($event)"
            @commit="layout.flushSpacing()"
          >
            <template #icon>
              <icon-lucide-gap-horizontal
                v-if="layout.spacingAxis.value === 'horizontal'"
                class="size-3"
              />
              <icon-lucide-gap-vertical v-else class="size-3" />
            </template>
          </NumberField>
        </Tip>
      </PanelGrid>
    </template>

    <ClipContentControl
      v-if="layout.clipsContent.value !== undefined && extra('clip', clips)"
      :label="short ? messages.hideOutside : undefined"
    />
  </PanelSection>
</template>
