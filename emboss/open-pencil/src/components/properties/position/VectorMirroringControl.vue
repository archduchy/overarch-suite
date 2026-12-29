<script setup lang="ts">
import { computed } from 'vue'

import type { HandleMirroring } from '@open-pencil/scene-graph'
import { useHandleMirroring } from '@open-pencil/vue/controls/position'
import { useMessages } from '@open-pencil/vue/i18n'

import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

const panels = useMessages('panels')
const { mirroring, setMirroring } = useHandleMirroring()

/** Empty stands for points that mirror differently; no option has it. */
const selected = computed((): HandleMirroring | '' =>
  typeof mirroring.value === 'string' ? mirroring.value : ''
)
const options = computed((): { value: HandleMirroring | ''; label: string }[] => [
  { value: 'NONE', label: panels.value.mirrorNone },
  { value: 'ANGLE', label: panels.value.mirrorAngle },
  { value: 'ANGLE_AND_LENGTH', label: panels.value.mirrorAngleAndLength }
])
function choose(mode: HandleMirroring | '') {
  if (mode !== '') setMirroring(mode)
}
</script>

<template>
  <PanelFieldGroup v-if="mirroring !== undefined" :label="panels.handleMirroring" class="mt-1.5">
    <AppSelect
      data-property="handle-mirroring"
      :label="panels.handleMirroring"
      :model-value="selected"
      :placeholder="panels.mixed"
      :options="options"
      @update:model-value="choose"
    />
  </PanelFieldGroup>
</template>
