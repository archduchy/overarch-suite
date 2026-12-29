<script setup lang="ts">
import { computed } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import type { PrototypeSetVariable } from '@open-pencil/scene-graph/prototype'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { startingValue } from '@/app/editor/prototype/values'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import AppPickerField from '@/components/ui/select/AppPickerField.vue'
import { VARIABLE_TYPE_ICONS } from '@/components/variables/type-icons'

import ActionValueField from './ActionValueField.vue'

/** Which variable an action sets, and to what. */
const { action, source } = defineProps<{ action: PrototypeSetVariable; source: SceneNode }>()
const emit = defineEmits<{ change: [action: PrototypeSetVariable, gesture?: string] }>()
const store = useEditorStore()
const messages = useMessages('prototype')
const variables = useMessages('variables/panel')
const common = useMessages('common')

const items = useSceneComputed(() =>
  store.graph.getLiveVariables().map((variable) => ({
    value: variable.id,
    label: variable.name,
    group: store.graph.variableCollections.get(variable.collectionId)?.name,
    type: variable.type
  }))
)
const types = computed(() => new Map(items.value.map(({ value, type }) => [value, type])))

/** A copy per read: the graph edits a variable in place, which would not tell the field. */
const variable = useSceneComputed(() => {
  const found = action.variableId === null ? null : store.graph.variables.get(action.variableId)
  return found ? { ...found } : null
})
/** What the field reads for a deleted variable, which the list leaves out. */
const placeholder = computed(() => {
  if (action.variableId === null) return messages.value.chooseVariable
  return variable.value?.name ?? messages.value.missingVariable
})

const variableId = computed({
  get: () => action.variableId ?? '',
  set: (next: string) => {
    const chosen = store.graph.variables.get(next)
    if (!chosen || next === action.variableId) return
    const keeps = action.value !== null && variable.value?.type === chosen.type
    const value = keeps ? action.value : startingValue(store.graph, source.id, chosen)
    emit('change', { ...action, variableId: next, value })
  }
})
</script>

<template>
  <PanelFieldGroup :label="messages.variable">
    <AppPickerField
      v-model="variableId"
      :label="messages.variable"
      :items="items"
      :placeholder="placeholder"
      :search-placeholder="variables.searchVariables"
      :empty-label="variables.noMatchingVariables"
      :close-label="common.close"
      data-property="action-variable"
    >
      <template #leading="{ item }">
        <component
          :is="VARIABLE_TYPE_ICONS[types.get(item.value) ?? 'STRING']"
          class="size-3.5 text-muted"
        />
      </template>
    </AppPickerField>
  </PanelFieldGroup>
  <ActionValueField
    v-if="variable"
    :target="variable"
    :value="action.value"
    :label="messages.value"
    :source="source"
    @change="(value, gesture) => emit('change', { ...action, value }, gesture)"
  />
</template>
