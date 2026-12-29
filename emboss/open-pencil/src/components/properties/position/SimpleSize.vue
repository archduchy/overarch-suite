<script setup lang="ts">
import { computed } from 'vue'

import { layerResizes } from '@open-pencil/scene-graph/generated'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'
import { LayoutControlsRoot } from '@open-pencil/vue/primitives/LayoutControls'
import { PositionControlsRoot } from '@open-pencil/vue/primitives/PositionControls'

import { useEditorStore } from '@/app/editor/active-store'
import { useSimpleSection } from '@/app/editor/simple'
import { hasSection } from '@/app/editor/simple/sections'
import { hasOwnSizing } from '@/app/editor/simple/size'
import NumberField from '@/components/inputs/NumberField.vue'
import ClipContentControl from '@/components/properties/layout/ClipContentControl.vue'
import SizeControls from '@/components/properties/layout/size/SizeControls.vue'
import Tip from '@/components/ui/overlay/Tip.vue'
import PanelGrid from '@/components/ui/panel/PanelGrid.vue'

/**
 * Width and height beside the position, where the simple editor has them. A layer that hugs, fills,
 * or keeps to a limit or a ratio shows the full size controls, which say so.
 */
const store = useEditorStore()
const panels = useMessages('panels')
const messages = useMessages('simple')
const { extra } = useSimpleSection('layout')

const several = computed(() => store.state.selectedIds.size > 1)
const resizes = useSceneComputed(() => store.getSelectedNodes().every(layerResizes))
const sized = useSceneComputed(() =>
  store.getSelectedNodes().some((node) => hasOwnSizing(store.graph, node))
)
/** Content cut off at the edge, unless the auto layout controls below already offer that. */
const clips = useSceneComputed(() => {
  const nodes = store.getSelectedNodes()
  return nodes.some((node) => node.clipsContent) && !hasSection('layout', nodes, store.graph)
})
</script>

<template>
  <template v-if="resizes">
    <div v-if="!several && extra('sizing', sized)" class="mt-1.5">
      <LayoutControlsRoot v-slot="ctx">
        <SizeControls v-if="ctx.node" named />
      </LayoutControlsRoot>
    </div>
    <PositionControlsRoot v-else v-slot="{ wValue, hValue, placeable, actions }">
      <PanelGrid :columns="2" class="mt-1.5" data-test-id="layer-size">
        <Tip :label="panels.width">
          <NumberField
            :icon="panels.width"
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
            :icon="panels.height"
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
    <ClipContentControl v-if="extra('clip', clips)" :label="messages.hideOutside" />
  </template>
</template>
