<script setup lang="ts">
import { tv } from 'tailwind-variants'

import type { SceneNode } from '@open-pencil/scene-graph'
import { pageFlows } from '@open-pencil/scene-graph/prototype'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import IconButton from '@/components/ui/button/IconButton.vue'
import PanelItemRow from '@/components/ui/panel/PanelItemRow.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import panelTheme from '@/theme/prototype/panel'

/** The page's flows: a click goes to the screen one starts at, and its button plays it. */
const { edits } = defineProps<{ edits: boolean }>()
const store = useEditorStore()
const messages = useMessages('prototype')
const ui = tv(panelTheme)()

const flows = useSceneComputed<SceneNode[]>(() => pageFlows(store.graph, store.state.currentPageId))

function show(id: string) {
  store.select([id])
  store.zoomToSelection()
}
</script>

<template>
  <PanelSection section="flows" :label="messages.flows" data-test-id="prototype-flows">
    <p v-if="flows.length === 0" :class="ui.hint()">{{ messages.noFlows }}</p>
    <div v-else :class="ui.rows()">
      <PanelItemRow v-for="flow in flows" :key="flow.id" :class="ui.row()" data-test-id="flow-row">
        <button type="button" :class="ui.open()" @click="show(flow.id)">
          <icon-lucide-circle-play :class="ui.icon()" />
          <span :class="ui.summary()">{{ flow.flowStart?.name }}</span>
        </button>
        <template #rail="{ removeClass }">
          <IconButton
            v-if="edits"
            :label="messages.removeFlowStart"
            :class="removeClass"
            @click="store.removeFlowStart([flow.id])"
          >
            <icon-lucide-minus class="size-3.5" />
          </IconButton>
          <IconButton
            :label="messages.playFlow({ name: flow.flowStart?.name ?? '' })"
            data-test-id="flow-play"
            @click="store.presentPrototype(flow.id)"
          >
            <icon-lucide-play class="size-3.5" />
          </IconButton>
        </template>
      </PanelItemRow>
    </div>
  </PanelSection>
</template>
