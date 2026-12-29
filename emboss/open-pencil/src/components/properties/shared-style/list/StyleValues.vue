<script setup lang="ts">
import type { SharedStyleType } from '@open-pencil/scene-graph'

import { provideTabEditorStore, useEditorStore } from '@/app/editor/active-store'
import { styleEditingStore } from '@/app/editor/styles/editing'
import EffectsSection from '@/components/properties/EffectsSection.vue'
import FillSection from '@/components/properties/FillSection.vue'
import LayoutGridSection from '@/components/properties/layout/guides/LayoutGridSection.vue'
import TextStyleFields from '@/components/properties/shared-style/list/TextStyleFields.vue'

/**
 * A style's values, edited by the panel's own sections: they see the style's layer as the
 * selection, and each edit reaches everything that uses the style. Keyed by the style, as the
 * sections keep the store they were given.
 */
const { styleId, nodeId, type } = defineProps<{
  styleId: string
  nodeId: string
  type: SharedStyleType
}>()
provideTabEditorStore(styleEditingStore(useEditorStore(), styleId, nodeId))
</script>

<template>
  <TextStyleFields v-if="type === 'TEXT'" />
  <FillSection v-else-if="type === 'FILL'" />
  <EffectsSection v-else-if="type === 'EFFECT'" />
  <LayoutGridSection v-else />
</template>
