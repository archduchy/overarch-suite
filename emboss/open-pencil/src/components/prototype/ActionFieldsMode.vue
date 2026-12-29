<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import type { PrototypeSetMode } from '@open-pencil/scene-graph/prototype'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import panelTheme from '@/theme/prototype/panel'

/** Which mode of a collection's variables the page changes to. */
const { action } = defineProps<{ action: PrototypeSetMode }>()
const emit = defineEmits<{ change: [action: PrototypeSetMode] }>()
const store = useEditorStore()
const messages = useMessages('prototype')
const ui = tv(panelTheme)()

/** The collections with modes to change between, and the one that is chosen. */
const collections = useSceneComputed(() =>
  store.graph
    .getLiveCollections()
    .filter(({ id, modes }) => modes.length > 1 || id === action.collectionId)
    .map(({ id, name, modes }) => ({
      value: id,
      label: name,
      modes: modes.map((mode) => ({ value: mode.modeId, label: mode.name }))
    }))
)
const modes = computed(
  () => collections.value.find(({ value }) => value === action.collectionId)?.modes ?? []
)
const collectionId = computed({
  get: () => action.collectionId ?? '',
  set: (next: string) => {
    if (next !== action.collectionId)
      emit('change', { ...action, collectionId: next, modeId: null })
  }
})
const modeId = computed({
  get: () => action.modeId ?? '',
  set: (next: string) => emit('change', { ...action, modeId: next })
})
</script>

<template>
  <PanelFieldGroup :label="messages.collection">
    <AppSelect
      v-model="collectionId"
      :label="messages.collection"
      :options="collections"
      :placeholder="
        action.collectionId === null ? messages.chooseCollection : messages.missingCollection
      "
      data-property="action-collection"
    />
  </PanelFieldGroup>
  <p v-if="collections.length === 0" :class="ui.hint()">{{ messages.noModes }}</p>
  <PanelFieldGroup v-if="action.collectionId !== null" :label="messages.mode">
    <AppSelect
      v-model="modeId"
      :label="messages.mode"
      :options="modes"
      :placeholder="action.modeId === null ? messages.chooseMode : messages.missingMode"
      data-property="action-mode"
    />
  </PanelFieldGroup>
</template>
