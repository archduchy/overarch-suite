<script setup lang="ts">
import { computed, ref } from 'vue'

import { panelNumber } from '@open-pencil/core/geometry'
import { counterAxisSpacingOf } from '@open-pencil/scene-graph/layout'
import { useMessages } from '@open-pencil/vue/i18n'
import { useRetainedPopup } from '@open-pencil/vue/lifecycle/retention'
import { useLayoutControlsContext } from '@open-pencil/vue/primitives/LayoutControls'

import VariableNumberField from '@/components/properties/VariableNumberField.vue'
import PanelField from '@/components/ui/panel/PanelField.vue'
import AppSelectContent from '@/components/ui/select/AppSelectContent.vue'
import AppSelectItem from '@/components/ui/select/AppSelectItem.vue'
import AppSelectRoot from '@/components/ui/select/AppSelectRoot.vue'
import SelectFieldTrigger from '@/components/ui/select/SelectFieldTrigger.vue'

const { axis = 'primary', name } = defineProps<{
  axis?: 'primary' | 'counter'
  /** What the field is called where it stands under a name of its own. */
  name?: string
}>()
const ctx = useLayoutControlsContext()
const { open: popupOpen, portalActive } = useRetainedPopup()
const panels = useMessages('panels')
const anchor = ref<HTMLElement | null>(null)
const prop = computed(() => (axis === 'primary' ? 'itemSpacing' : 'counterAxisSpacing'))
const horizontal = computed(() => (ctx.node.layoutMode === 'HORIZONTAL') === (axis === 'primary'))
const label = computed(
  () => name ?? (horizontal.value ? panels.value.horizontalGap : panels.value.verticalGap)
)
const wraps = computed(() => ctx.node.layoutWrap === 'WRAP')
// Auto spreads the children along a single line, and the lines of a wrapping frame across it.
const auto = computed(() => {
  if (axis === 'counter') return ctx.node.counterAxisAlignContent === 'SPACE_BETWEEN'
  return ctx.gapAuto && !wraps.value
})
const allowAuto = computed(() => axis === 'counter' || !wraps.value)
const spacing = computed(() =>
  axis === 'primary' ? ctx.node.itemSpacing : counterAxisSpacingOf(ctx.node)
)
// A negative gap overlaps the layers; between wrapped lines Figma takes none, as CSS has none.
const min = computed(() => (axis === 'counter' ? 0 : undefined))
const testId = computed(() => (axis === 'primary' ? 'layout-gap' : 'layout-cross-gap'))
function setMode(value: string) {
  if (axis === 'primary') ctx.setGapAuto(value === 'AUTO')
  else ctx.setRowsAuto(value === 'AUTO')
}
</script>

<template>
  <AppSelectRoot
    v-model:open="popupOpen"
    :model-value="auto ? 'AUTO' : 'FIXED'"
    @update:model-value="setMode"
  >
    <div ref="anchor" class="min-w-0">
      <PanelField v-if="auto" :data-test-id="`${testId}-input`">
        <template #leading>
          <icon-lucide-align-horizontal-space-between v-if="horizontal" class="size-3.5" />
          <icon-lucide-align-vertical-space-between v-else class="size-3.5" />
        </template>
        {{ panels.auto }}
        <template #trailing>
          <SelectFieldTrigger
            :data-test-id="`${testId}-menu`"
            :label="label"
            :reference="anchor ?? undefined"
          />
        </template>
      </PanelField>
      <VariableNumberField
        :round="panelNumber"
        v-else
        :data-test-id="`${testId}-input`"
        :aria-label="label"
        :model-value="panelNumber(spacing)"
        :min="min"
        :node-id="ctx.node.id"
        :binding-path="prop"
        @update:model-value="ctx.updateProp(prop, $event)"
        @commit="(value, previous) => ctx.commitProp(prop, value, previous)"
        @cancel="ctx.cancelPreview"
      >
        <template #icon>
          <icon-lucide-gap-horizontal v-if="horizontal" class="size-3.5" />
          <icon-lucide-gap-vertical v-else class="size-3.5" />
        </template>
        <template v-if="allowAuto" #menu>
          <SelectFieldTrigger
            :data-test-id="`${testId}-menu`"
            :label="label"
            :reference="anchor ?? undefined"
          />
        </template>
      </VariableNumberField>
    </div>
    <AppSelectContent v-if="allowAuto && portalActive" align="end">
      <AppSelectItem v-for="mode in ['FIXED', 'AUTO']" :key="mode" :value="mode">
        {{ mode === 'AUTO' ? panels.auto : panelNumber(spacing) }}
      </AppSelectItem>
    </AppSelectContent>
  </AppSelectRoot>
</template>
