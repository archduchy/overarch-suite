<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import type { LayoutAlign, LayoutCounterAlign } from '@open-pencil/scene-graph'
import { useMessages } from '@open-pencil/vue/i18n'
import { useLayoutControlsContext } from '@open-pencil/vue/primitives/LayoutControls'

import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import SegmentedControl, {
  type SegmentedControlOption
} from '@/components/ui/select/SegmentedControl.vue'
import simpleLayoutTheme from '@/theme/simple/layout'

/** Where an auto layout's layers stand, a row of words for each way. */
type Place = 'MIN' | 'CENTER' | 'MAX'

const ctx = useLayoutControlsContext()
const messages = useMessages('simple')
const styles = tv(simpleLayoutTheme)()

const across = computed(() => ctx.node.layoutMode === 'HORIZONTAL')
// Text baselines line up in the top row of a horizontal flow, the only one that offers them.
const baseline = computed(() => across.value && ctx.node.counterAxisAlign === 'BASELINE')
const primary = computed(() => ctx.node.primaryAxisAlign)
const counter = computed(() => (baseline.value ? 'MIN' : ctx.node.counterAxisAlign))

const rows = computed(() => {
  const words = messages.value
  const horizontal: SegmentedControlOption<Place>[] = [
    { value: 'MIN', label: words.left },
    { value: 'CENTER', label: words.center },
    { value: 'MAX', label: words.right }
  ]
  const vertical: SegmentedControlOption<Place>[] = [
    { value: 'MIN', label: words.top },
    { value: 'CENTER', label: words.middle },
    { value: 'MAX', label: words.bottom }
  ]
  return [
    { label: words.alignAcross, options: horizontal, primary: across.value },
    { label: words.alignDown, options: vertical, primary: !across.value }
    // Layers spread over the whole length have no place to choose along it.
  ].filter((row) => !(row.primary && ctx.gapAuto))
})

function place(alongFlow: boolean, value: Place) {
  const nextPrimary: LayoutAlign = alongFlow ? value : primary.value
  const nextCounter: LayoutCounterAlign = alongFlow ? ctx.node.counterAxisAlign : value
  // The top row keeps the baselines lined up, as in the full editor.
  ctx.setAlignment(nextPrimary, baseline.value && nextCounter === 'MIN' ? 'BASELINE' : nextCounter)
}
</script>

<template>
  <PanelFieldGroup
    v-for="row in rows"
    :key="row.label"
    :label="row.label"
    data-test-id="simple-layout-align"
  >
    <SegmentedControl
      dir="ltr"
      :model-value="row.primary ? primary : counter"
      :options="row.options"
      :label="row.label"
      :ui="{ root: styles.choices() }"
      @change="place(row.primary, $event as Place)"
    />
  </PanelFieldGroup>
</template>
