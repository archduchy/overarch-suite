<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { panelNumber } from '@open-pencil/core/geometry'
import type { LayoutDirection } from '@open-pencil/scene-graph'
import { useMessages } from '@open-pencil/vue/i18n'
import { useLayoutControlsContext } from '@open-pencil/vue/primitives/LayoutControls'

import type { SimpleSection } from '@/app/editor/simple'
import { layoutExtras } from '@/app/editor/simple/layout'
import LayoutAdvancedPopover from '@/components/properties/layout/advanced/LayoutAdvancedPopover.vue'
import ClipContentControl from '@/components/properties/layout/ClipContentControl.vue'
import FlexGapField from '@/components/properties/layout/flex/FlexGapField.vue'
import GridControls from '@/components/properties/layout/grid/GridControls.vue'
import LayoutWrapToggle from '@/components/properties/layout/LayoutWrapToggle.vue'
import SimpleLayoutAlign from '@/components/properties/layout/simple/SimpleLayoutAlign.vue'
import SimpleLayoutDirection from '@/components/properties/layout/simple/SimpleLayoutDirection.vue'
import SimpleLayoutPadding from '@/components/properties/layout/simple/SimpleLayoutPadding.vue'
import VariableNumberField from '@/components/properties/VariableNumberField.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelGrid from '@/components/ui/panel/PanelGrid.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import simpleLayoutTheme from '@/theme/simple/layout'

/**
 * Auto layout in the simple editor: which way the layers run, the space between and around them,
 * and where they stand. The rest of the full section shows only on a frame that uses it.
 */
const { extra } = defineProps<{ extra: SimpleSection['extra'] }>()

const ctx = useLayoutControlsContext()
const messages = useMessages('simple')
const panels = useMessages('panels')
const styles = tv(simpleLayoutTheme)()

const used = computed(() => layoutExtras(ctx.node))
const paddings = computed(() => {
  // Both are asked, so that each is remembered while the numbers are being changed.
  const four = extra('four-paddings', used.value.fourPaddings)
  const two = extra('two-paddings', used.value.twoPaddings)
  if (four) return 'four'
  return two ? 'two' : 'one'
})
/** What the space between the lines of a wrapping frame is called. */
const linesName = computed(() =>
  ctx.node.layoutMode === 'HORIZONTAL'
    ? messages.value.spaceBetweenRows
    : messages.value.spaceBetweenColumns
)
const directions = computed((): { value: LayoutDirection; label: string }[] => [
  { value: 'AUTO', label: panels.value.auto },
  { value: 'LTR', label: messages.value.leftToRight },
  { value: 'RTL', label: messages.value.rightToLeft }
])
</script>

<template>
  <PanelSection section="layout" :label="messages.layersInside" data-test-id="simple-layout">
    <template v-if="extra('settings', used.settings)" #actions>
      <LayoutAdvancedPopover v-if="ctx.isFlex || ctx.isGrid" />
    </template>
    <div :class="styles.root()">
      <SimpleLayoutDirection :grid="extra('grid', ctx.isGrid)" />

      <template v-if="ctx.isFlex">
        <PanelGrid :columns="2">
          <PanelFieldGroup :label="messages.spaceBetween">
            <!-- With the choice between a number and spreading out, where spreading is used. -->
            <FlexGapField v-if="extra('spread', used.spread)" :name="messages.spaceBetween" />
            <VariableNumberField
              v-else
              :round="panelNumber"
              data-test-id="simple-space-between"
              :aria-label="messages.spaceBetween"
              :model-value="panelNumber(ctx.node.itemSpacing)"
              :node-id="ctx.node.id"
              binding-path="itemSpacing"
              @update:model-value="ctx.updateProp('itemSpacing', $event)"
              @commit="
                (value: number, previous: number) => ctx.commitProp('itemSpacing', value, previous)
              "
              @cancel="ctx.cancelPreview"
            />
          </PanelFieldGroup>
          <SimpleLayoutPadding v-if="paddings === 'one'" fields="one" />
        </PanelGrid>
        <template v-if="extra('wrap', used.wrap)">
          <div :class="styles.named()">
            <span>{{ panels.layoutWrap }}</span>
            <LayoutWrapToggle />
          </div>
          <PanelFieldGroup v-if="used.wrap" :label="linesName">
            <FlexGapField axis="counter" :name="linesName" />
          </PanelFieldGroup>
        </template>
        <SimpleLayoutPadding v-if="paddings !== 'one'" :fields="paddings" />
        <SimpleLayoutAlign />
        <PanelFieldGroup
          v-if="extra('reading-direction', used.readingDirection)"
          :label="messages.readingDirection"
        >
          <AppSelect
            :label="messages.readingDirection"
            :model-value="ctx.layoutDirection"
            :options="directions"
            @update:model-value="ctx.setLayoutDirection($event as LayoutDirection)"
          />
        </PanelFieldGroup>
      </template>
      <template v-else-if="ctx.isGrid">
        <div><GridControls /></div>
        <SimpleLayoutPadding :fields="paddings" />
      </template>
    </div>
    <ClipContentControl v-if="extra('clip', used.clips)" :label="messages.hideOutside" />
  </PanelSection>
</template>
