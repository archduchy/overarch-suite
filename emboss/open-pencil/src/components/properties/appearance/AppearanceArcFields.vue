<script setup lang="ts">
import { useArcControls } from '@open-pencil/vue/controls/appearance'
import { useMessages } from '@open-pencil/vue/i18n'

import NumberField from '@/components/inputs/NumberField.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelGrid from '@/components/ui/panel/PanelGrid.vue'

const arc = useArcControls()
const panels = useMessages('panels')
</script>

<template>
  <PanelGrid v-if="arc.active.value" :columns="3" class="mt-1.5">
    <PanelFieldGroup :label="panels.arcStart">
      <NumberField
        suffix="°"
        data-property="arc-start"
        :aria-label="panels.arcStart"
        :model-value="arc.start.value"
        @update:model-value="arc.update('start', $event)"
        @commit="arc.commit"
        @cancel="arc.cancel"
      />
    </PanelFieldGroup>
    <PanelFieldGroup :label="panels.arcSweep">
      <NumberField
        suffix="%"
        data-property="arc-sweep"
        :aria-label="panels.arcSweep"
        :model-value="arc.sweep.value"
        :min="-100"
        :max="100"
        @update:model-value="arc.update('sweep', $event)"
        @commit="arc.commit"
        @cancel="arc.cancel"
      />
    </PanelFieldGroup>
    <PanelFieldGroup :label="panels.arcRatio">
      <NumberField
        suffix="%"
        data-property="arc-ratio"
        :aria-label="panels.arcRatio"
        :model-value="arc.ratio.value"
        :min="0"
        :max="100"
        @update:model-value="arc.update('ratio', $event)"
        @commit="arc.commit"
        @cancel="arc.cancel"
      />
    </PanelFieldGroup>
    <template #actions />
  </PanelGrid>
</template>
