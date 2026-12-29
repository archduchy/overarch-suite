<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import type { LayoutMode } from '@open-pencil/scene-graph'
import { MIXED } from '@open-pencil/vue/controls/node-props'
import { useSelectionLayout } from '@open-pencil/vue/controls/selection-layout'
import { useMessages } from '@open-pencil/vue/i18n'

import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import SegmentedControl, {
  type SegmentedControlOption
} from '@/components/ui/select/SegmentedControl.vue'
import simpleLayoutTheme from '@/theme/simple/layout'

/** Which way the layers inside run, in words. `grid`: also offers a grid, for one that is used. */
const { grid = false } = defineProps<{ grid?: boolean }>()

const layout = useSelectionLayout()
const messages = useMessages('simple')
const styles = tv(simpleLayoutTheme)()

const options = computed((): SegmentedControlOption<LayoutMode>[] => [
  { value: 'HORIZONTAL', label: messages.value.across },
  { value: 'VERTICAL', label: messages.value.down },
  ...(grid ? [{ value: 'GRID' as const, label: messages.value.grid }] : []),
  { value: 'NONE', label: messages.value.free }
])
// Layers that run different ways leave every option off.
const mode = computed(() => {
  const value = layout.layoutMode.value
  return value === MIXED || value === undefined ? '' : value
})
</script>

<template>
  <PanelFieldGroup :label="messages.direction" data-test-id="simple-layout-direction">
    <SegmentedControl
      :model-value="mode"
      :options="options"
      :label="messages.direction"
      :ui="{ root: styles.choices() }"
      @change="layout.setLayoutMode($event as LayoutMode)"
    />
  </PanelFieldGroup>
</template>
