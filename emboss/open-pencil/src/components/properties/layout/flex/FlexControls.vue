<script setup lang="ts">
import { computed } from 'vue'

import type { LayoutAlign, LayoutCounterAlign, LayoutDirection } from '@open-pencil/scene-graph'
import { useMessages } from '@open-pencil/vue/i18n'
import { useLayoutControlsContext } from '@open-pencil/vue/primitives/LayoutControls'

import AppSelect from '@/components/ui/select/AppSelect.vue'

import LayoutAlignmentControl from '../alignment/LayoutAlignmentControl.vue'
import ClipContentControl from '../ClipContentControl.vue'
import PaddingControls from '../padding/PaddingControls.vue'
import FlexGapField from './FlexGapField.vue'

const ctx = useLayoutControlsContext()
const panels = useMessages('panels')
// Baseline alignment sits in the top row of a horizontal flow, the only one that offers it.
const baseline = computed(
  () => ctx.node.layoutMode === 'HORIZONTAL' && ctx.node.counterAxisAlign === 'BASELINE'
)
const shownCounterAlign = computed(() => (baseline.value ? 'MIN' : ctx.node.counterAxisAlign))
function selectAlignment(primary: LayoutAlign, counter: LayoutCounterAlign) {
  ctx.setAlignment(
    ctx.gapAuto ? 'SPACE_BETWEEN' : primary,
    baseline.value && counter === 'MIN' ? 'BASELINE' : counter
  )
}
const alignmentCells = computed(() => {
  const horizontal = [
    panels.value.alignLeft,
    panels.value.alignCenterHorizontally,
    panels.value.alignRight
  ]
  const vertical = [
    panels.value.alignTop,
    panels.value.alignCenterVertically,
    panels.value.alignBottom
  ]
  return ctx.alignGrid.map((cell, index) => ({
    ...cell,
    label: `${vertical[Math.floor(index / 3)]}, ${horizontal[index % 3]}`,
    active:
      ctx.node.primaryAxisAlign === (ctx.gapAuto ? 'SPACE_BETWEEN' : cell.primary) &&
      shownCounterAlign.value === cell.counter
  }))
})
</script>

<template>
  <div class="mt-2">
    <label class="mb-1 block text-2xs text-muted">{{ panels.direction }}</label>
    <AppSelect
      :label="panels.direction"
      :model-value="ctx.layoutDirection"
      :options="[
        { value: 'AUTO', label: panels.auto },
        { value: 'LTR', label: 'LTR' },
        { value: 'RTL', label: 'RTL' }
      ]"
      @update:model-value="ctx.setLayoutDirection($event as LayoutDirection)"
    />
  </div>
  <div class="mt-2 grid grid-cols-[4.875rem_minmax(0,1fr)] items-start gap-3">
    <LayoutAlignmentControl
      data-test-id="layout-alignment-grid"
      :label="panels.alignment"
      :cells="alignmentCells"
      @select="selectAlignment"
    />
    <div class="flex min-w-0 flex-col gap-1.5" data-test-id="layout-gap">
      <FlexGapField />
      <FlexGapField v-if="ctx.node.layoutWrap === 'WRAP'" axis="counter" />
    </div>
  </div>
  <PaddingControls />
  <ClipContentControl />
</template>
