<script setup lang="ts">
import { isEqual, omit } from 'es-toolkit'
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import type { PrototypeInteraction } from '@open-pencil/scene-graph/prototype'

import { useEditorStore } from '@/app/editor/active-store'
import { usePrototypeLabels } from '@/app/editor/prototype/labels'
import { openInteraction } from '@/app/editor/prototype/open'
import IconButton from '@/components/ui/button/IconButton.vue'
import PanelItemRow from '@/components/ui/panel/PanelItemRow.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import panelTheme from '@/theme/prototype/panel'

import InteractionPopover from './InteractionPopover.vue'

/** What the selected layers do when they are used; layers that do the same are edited together. */
const { nodes } = defineProps<{ nodes: SceneNode[] }>()
const store = useEditorStore()
const { messages, triggerSummary, actionSummary } = usePrototypeLabels()
const ui = tv(panelTheme)()

const ids = computed(() => nodes.map(({ id }) => id))
const plain = (list: PrototypeInteraction[]) => list.map((item) => omit(item, ['id']))
const mixed = computed(() => {
  const first = plain(nodes[0]?.interactions ?? [])
  return nodes.some(({ interactions }) => !isEqual(plain(interactions), first))
})
const rows = computed(() => (mixed.value ? [] : (nodes.at(0)?.interactions ?? [])))

const open = openInteraction(store)
const isOpen = (index: number) =>
  open.value?.index === index && ids.value.includes(open.value.nodeId)
function setOpen(index: number, shown: boolean) {
  const nodeId = ids.value.at(0)
  if (shown && nodeId) open.value = { nodeId, index }
  else if (isOpen(index)) open.value = null
}

function add() {
  const index = rows.value.length
  store.addInteraction(ids.value)
  if (!mixed.value) setOpen(index, true)
}
function remove(index: number) {
  open.value = null
  store.removeInteraction(ids.value, index)
}
</script>

<template>
  <PanelSection
    section="interactions"
    :label="messages.interactions"
    :empty="!mixed && rows.length === 0"
    data-test-id="prototype-interactions"
  >
    <template #actions>
      <IconButton :label="messages.addInteraction" data-test-id="interaction-add" @click="add">
        <icon-lucide-plus class="size-3.5" />
      </IconButton>
    </template>
    <p v-if="mixed" :class="ui.hint()">
      {{ messages.mixedInteractions }}. {{ messages.replaceMixed }}.
    </p>
    <div v-else-if="rows.length > 0" :class="ui.rows()">
      <PanelItemRow
        v-for="(interaction, index) in rows"
        :key="interaction.id"
        :class="ui.row()"
        :data-open="isOpen(index) || undefined"
        data-test-id="interaction-row"
      >
        <InteractionPopover
          :node-ids="ids"
          :source="nodes[0]"
          :interaction="interaction"
          :index="index"
          :open="isOpen(index)"
          @update:open="setOpen(index, $event)"
        >
          <button
            type="button"
            :class="ui.open()"
            :aria-label="
              messages.editInteraction({
                summary: messages.interactionSummary({
                  trigger: triggerSummary(interaction),
                  action: actionSummary(store.graph, interaction)
                })
              })
            "
          >
            <icon-lucide-mouse-pointer-click :class="ui.icon()" />
            <span :class="ui.trigger()">{{ triggerSummary(interaction) }}</span>
            <span :class="ui.summary()">{{ actionSummary(store.graph, interaction) }}</span>
          </button>
        </InteractionPopover>
        <template #rail="{ removeClass }">
          <IconButton
            :label="messages.removeInteraction"
            :class="removeClass"
            data-test-id="interaction-remove"
            @click="remove(index)"
          >
            <icon-lucide-minus class="size-3.5" />
          </IconButton>
        </template>
      </PanelItemRow>
    </div>
  </PanelSection>
</template>
