<script setup lang="ts">
import { computed } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import IconButton from '@/components/ui/button/IconButton.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'

import CommitInput from './CommitInput.vue'

/** Whether flows start at the selected screens, and the name and description of one that does. */
const { screens } = defineProps<{ screens: SceneNode[] }>()
const store = useEditorStore()
const messages = useMessages('prototype')

const ids = computed(() => screens.map(({ id }) => id))
const starts = computed(() => screens.every(({ flowStart }) => flowStart !== null))
const only = computed(() => (screens.length === 1 ? screens[0] : null))
</script>

<template>
  <PanelSection
    section="flow-start"
    :label="messages.flowStart"
    :empty="!starts"
    data-test-id="prototype-flow-start"
  >
    <template #actions>
      <IconButton
        v-if="starts && only"
        :label="messages.playFlow({ name: only.flowStart?.name ?? '' })"
        @click="store.presentPrototype(only.id)"
      >
        <icon-lucide-play class="size-3.5" />
      </IconButton>
      <IconButton
        v-if="starts"
        :label="messages.removeFlowStart"
        data-test-id="flow-start-remove"
        @click="store.removeFlowStart(ids)"
      >
        <icon-lucide-minus class="size-3.5" />
      </IconButton>
      <IconButton
        v-else
        :label="messages.addFlowStart"
        data-test-id="flow-start-add"
        @click="store.addFlowStart(ids)"
      >
        <icon-lucide-plus class="size-3.5" />
      </IconButton>
    </template>
    <div v-if="starts && only" :key="only.id" class="flex flex-col gap-2">
      <PanelFieldGroup :label="messages.flowName">
        <CommitInput
          :value="only.flowStart?.name ?? ''"
          :label="messages.flowName"
          name="flow-name"
          required
          @commit="store.updateFlowStart([only.id], { name: $event })"
        />
      </PanelFieldGroup>
      <PanelFieldGroup :label="messages.flowDescription">
        <CommitInput
          :value="only.flowStart?.description ?? ''"
          :label="messages.flowDescription"
          name="flow-description"
          @commit="store.updateFlowStart([only.id], { description: $event })"
        />
      </PanelFieldGroup>
    </div>
  </PanelSection>
</template>
