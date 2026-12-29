<script setup lang="ts">
import { computed } from 'vue'

import {
  useFontFamilyBindingProvider,
  useFontStyleBindingProvider
} from '@open-pencil/vue/controls/binding-provider'
import { useMessages } from '@open-pencil/vue/i18n'
import { BindableValueRoot } from '@open-pencil/vue/primitives/BindableValue'

import { useVariableButton } from '@/app/editor/simple'
import VariableBindingPicker from '@/components/properties/binding/VariableBindingPicker.vue'
import { BindingPill } from '@/components/ui/binding'

/**
 * A font control with the variable button that binds it: the family, or the face, which binds to
 * a style's name or to a weight. A bound value shows in the control as any other does.
 */
const { field, nodeIds, value } = defineProps<{
  field: 'fontFamily' | 'fontStyle'
  nodeIds: readonly string[]
  value: string
}>()

const panels = useMessages('panels')
const common = useMessages('common')
const provider =
  field === 'fontFamily' ? useFontFamilyBindingProvider() : useFontStyleBindingProvider()
const showsVariableButton = useVariableButton()
const targets = computed(() => nodeIds.map((nodeId) => ({ nodeId, path: field })))
</script>

<template>
  <BindableValueRoot v-slot="binding" :provider="provider" :targets="targets" :value="value">
    <div class="flex min-w-0 flex-1 items-center gap-1" :data-property="field">
      <!-- With no value to show, the binding names its variable; the control is a way out of it. -->
      <BindingPill
        v-if="binding.state === 'unresolved'"
        unresolved
        :label="binding.variable?.name ?? binding.bindingId ?? panels.unresolvedVariable"
        :tooltip="panels.unresolvedVariable"
      />
      <div class="min-w-0 flex-1"><slot /></div>
      <VariableBindingPicker
        v-if="showsVariableButton(binding.state)"
        :trigger-label="panels.applyVariable"
        :search-placeholder="common.search"
        :empty-label="panels.noVariablesFound"
        :detach-label="panels.detachVariable"
      />
    </div>
  </BindableValueRoot>
</template>
