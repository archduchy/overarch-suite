<script setup lang="ts">
import { PopoverClose, PopoverContent, PopoverPortal, PopoverTrigger } from 'reka-ui'

import { useMessages } from '@open-pencil/vue/i18n'
import { useRetainedPopup } from '@open-pencil/vue/lifecycle/retention'
import { useLayoutControlsContext } from '@open-pencil/vue/primitives/LayoutControls'

import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import { useInlineSide } from '@/components/ui/direction/inline-side'
import AppPopoverRoot from '@/components/ui/overlay/AppPopoverRoot.vue'
import { usePopoverUI } from '@/components/ui/overlay/popover'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import AppSwitch from '@/components/ui/toggle/AppSwitch.vue'

const ctx = useLayoutControlsContext()
const panels = useMessages('panels')
const common = useMessages('common')
const startSide = useInlineSide('start')
const { open: popupOpen, portalActive } = useRetainedPopup(undefined, undefined, 'picker')
const styles = usePopoverUI({
  content: 'w-60 max-w-[calc(100vw-1rem)]',
  header: 'flex items-center justify-between border-b border-border px-3 py-2',
  body: 'flex flex-col gap-3 p-3'
})
</script>

<template>
  <AppPopoverRoot v-model:open="popupOpen" overlay-kind="picker">
    <PopoverTrigger as-child>
      <IconButton :label="panels.autoLayoutSettings" size="xs" data-test-id="auto-layout-settings">
        <icon-lucide-sliders-horizontal class="size-3.5" />
      </IconButton>
    </PopoverTrigger>
    <PopoverPortal v-if="portalActive">
      <PopoverContent
        data-history="document"
        :side="startSide"
        align="start"
        :side-offset="8"
        :aria-label="panels.autoLayoutSettings"
        :class="styles.content"
      >
        <div :class="styles.header">
          <h3 class="text-xs font-semibold text-surface">{{ panels.autoLayoutSettings }}</h3>
          <PopoverClose as-child
            ><AppButton :aria-label="common.close"><icon-lucide-x class="size-3.5" /></AppButton
          ></PopoverClose>
        </div>
        <div :class="styles.body">
          <PanelFieldGroup :label="panels.layoutStrokes">
            <AppSelect
              :label="panels.layoutStrokes"
              data-test-id="auto-layout-strokes"
              :model-value="ctx.node.strokesIncludedInLayout ? 'INCLUDED' : 'EXCLUDED'"
              :options="[
                { value: 'EXCLUDED', label: panels.strokesExcluded },
                { value: 'INCLUDED', label: panels.strokesIncluded }
              ]"
              @update:model-value="ctx.setStrokesIncluded($event === 'INCLUDED')"
            />
          </PanelFieldGroup>
          <PanelFieldGroup :label="panels.canvasStacking">
            <AppSelect
              :label="panels.canvasStacking"
              data-test-id="auto-layout-stacking"
              :model-value="ctx.node.itemReverseZIndex ? 'FIRST' : 'LAST'"
              :options="[
                { value: 'LAST', label: panels.lastOnTop },
                { value: 'FIRST', label: panels.firstOnTop }
              ]"
              @update:model-value="ctx.setFirstOnTop($event === 'FIRST')"
            />
          </PanelFieldGroup>
          <div
            v-if="ctx.node.layoutMode === 'HORIZONTAL'"
            class="flex items-center justify-between gap-2 text-xs text-surface"
          >
            <span>{{ panels.textBaselineAlignment }}</span>
            <AppSwitch
              :label="panels.textBaselineAlignment"
              data-test-id="auto-layout-baseline"
              :model-value="ctx.node.counterAxisAlign === 'BASELINE'"
              @update:model-value="ctx.setBaselineAlign($event)"
            />
          </div>
        </div>
      </PopoverContent>
    </PopoverPortal>
  </AppPopoverRoot>
</template>
