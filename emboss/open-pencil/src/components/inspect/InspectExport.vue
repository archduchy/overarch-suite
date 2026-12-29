<script setup lang="ts">
import { ref } from 'vue'

import type { ExportFormatId } from '@open-pencil/scene-graph/export-format'
import { useExport } from '@open-pencil/vue/document/export'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import ExportScaleInput from '@/components/inputs/ExportScaleInput.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

/** Exports the inspected layer without adding an export setting to it, which would edit it. */
const { nodeId, name } = defineProps<{ nodeId: string; name: string }>()

const store = useEditorStore()
const messages = useMessages('dev-mode')
const panels = useMessages('panels')
const { formatOptions, scales, clampExportScale, formatSupportsScale } = useExport()
const format = ref<ExportFormatId>('png')
const scale = ref(1)
const exporting = ref(false)

async function run() {
  exporting.value = true
  try {
    await store.exportTargets([
      {
        target: { scope: 'node', nodeId },
        formatId: format.value,
        options: { scale: scale.value }
      }
    ])
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <PanelSection :label="panels.export">
    <div class="flex items-center gap-1.5">
      <div v-if="formatSupportsScale(format)" class="w-24 shrink-0">
        <ExportScaleInput
          v-model="scale"
          :presets="scales"
          :clamp="clampExportScale"
          :label="panels.exportScale"
        />
      </div>
      <AppSelect
        v-model="format"
        :options="formatOptions"
        :label="panels.exportFormat"
        :ui="{ trigger: 'w-auto flex-1' }"
        data-test-id="inspect-export-format"
      />
    </div>
    <AppButton
      color="primary"
      variant="solid"
      class="mt-1.5 w-full"
      :disabled="exporting"
      data-test-id="inspect-export"
      @click="run"
    >
      <span class="truncate">{{ messages.exportLayer({ name }) }}</span>
    </AppButton>
  </PanelSection>
</template>
