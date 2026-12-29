<script setup lang="ts">
import { computed } from 'vue'

import type { Fill, PatternAlignment, PatternTileType } from '@open-pencil/scene-graph'
import { patternSourceLayers } from '@open-pencil/vue/controls/fill'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import NumberField from '@/components/inputs/NumberField.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelGrid from '@/components/ui/panel/PanelGrid.vue'
import AppPickerField from '@/components/ui/select/AppPickerField.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

const { fill } = defineProps<{ fill: Fill }>()
const emit = defineEmits<{ update: [fill: Fill] }>()

const store = useEditorStore()
const panels = useMessages('panels')
const common = useMessages('common')

const sources = useSceneComputed(() =>
  patternSourceLayers(store.graph, store.state.currentPageId, store.state.selectedIds).map(
    (node) => ({ value: node.id, label: node.name })
  )
)
/** A source the list does not offer, such as one on another page, still shows by name. */
const sourceName = computed(() => {
  const id = fill.sourceNodeId
  return id ? store.graph.getNode(id)?.name : undefined
})
const items = computed(() => {
  const id = fill.sourceNodeId
  const name = sourceName.value
  if (!id || name === undefined || sources.value.some((item) => item.value === id))
    return sources.value
  return [{ value: id, label: name }, ...sources.value]
})

const tileTypes = computed((): { value: PatternTileType; label: string }[] => [
  { value: 'RECTANGULAR', label: panels.value.patternRectangular },
  { value: 'HORIZONTAL_HEXAGONAL', label: panels.value.patternHorizontalHex },
  { value: 'VERTICAL_HEXAGONAL', label: panels.value.patternVerticalHex }
])
const alignments = computed((): { value: PatternAlignment; label: string }[] => [
  { value: 'START', label: panels.value.patternStart },
  { value: 'CENTER', label: panels.value.patternCenter },
  { value: 'END', label: panels.value.patternEnd }
])

function patch(changes: Partial<Fill>) {
  emit('update', { ...fill, ...changes })
}

const scale = computed(() => Math.round((fill.scale && fill.scale > 0 ? fill.scale : 1) * 100))
function setScale(percent: number) {
  if (percent > 0) patch({ scale: percent / 100 })
}
/** Spacing is a share of the tile's own size, shown in percent. */
function spacing(axis: 'x' | 'y') {
  return Math.round((fill.patternSpacing?.[axis] ?? 0) * 100)
}
function setSpacing(axis: 'x' | 'y', percent: number) {
  const current = fill.patternSpacing ?? { x: 0, y: 0 }
  patch({ patternSpacing: { ...current, [axis]: percent / 100 } })
}
</script>

<template>
  <div class="space-y-2" data-test-id="pattern-fill-picker">
    <PanelFieldGroup :label="panels.patternSource">
      <AppPickerField
        :model-value="fill.sourceNodeId ?? ''"
        :items="items"
        :label="panels.patternSource"
        :placeholder="panels.patternSelectSource"
        :search-placeholder="panels.patternSearchLayers"
        :empty-label="panels.patternNoLayers"
        :close-label="common.close"
        data-test-id="pattern-fill-source"
        @update:model-value="patch({ sourceNodeId: $event })"
      />
    </PanelFieldGroup>
    <PanelFieldGroup :label="panels.patternTileType">
      <AppSelect
        :label="panels.patternTileType"
        :model-value="fill.patternTileType ?? 'RECTANGULAR'"
        :options="tileTypes"
        @update:model-value="patch({ patternTileType: $event })"
      />
    </PanelFieldGroup>
    <PanelFieldGroup :label="panels.patternScale">
      <NumberField
        suffix="%"
        data-property="pattern-scale"
        :aria-label="panels.patternScale"
        :model-value="scale"
        :min="1"
        @update:model-value="setScale"
      />
    </PanelFieldGroup>
    <PanelGrid :columns="2">
      <PanelFieldGroup :label="panels.patternSpacingX">
        <NumberField
          suffix="%"
          data-property="pattern-spacing-x"
          :aria-label="panels.patternSpacingX"
          :model-value="spacing('x')"
          @update:model-value="setSpacing('x', $event)"
        />
      </PanelFieldGroup>
      <PanelFieldGroup :label="panels.patternSpacingY">
        <NumberField
          suffix="%"
          data-property="pattern-spacing-y"
          :aria-label="panels.patternSpacingY"
          :model-value="spacing('y')"
          @update:model-value="setSpacing('y', $event)"
        />
      </PanelFieldGroup>
    </PanelGrid>
    <PanelFieldGroup :label="panels.patternHorizontalAlignment">
      <AppSelect
        :label="panels.patternHorizontalAlignment"
        :model-value="fill.horizontalAlignment ?? 'START'"
        :options="alignments"
        @update:model-value="patch({ horizontalAlignment: $event })"
      />
    </PanelFieldGroup>
    <PanelFieldGroup :label="panels.patternVerticalAlignment">
      <AppSelect
        :label="panels.patternVerticalAlignment"
        :model-value="fill.verticalAlignment ?? 'START'"
        :options="alignments"
        @update:model-value="patch({ verticalAlignment: $event })"
      />
    </PanelFieldGroup>
  </div>
</template>
