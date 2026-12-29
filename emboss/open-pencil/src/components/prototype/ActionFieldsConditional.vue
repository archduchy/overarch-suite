<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import type {
  ActionPath,
  PrototypeAction,
  PrototypeBlock,
  PrototypeConditional
} from '@open-pencil/scene-graph/prototype'
import { useMessages } from '@open-pencil/vue/i18n'

import {
  addElse,
  addElseIf,
  canRemoveBlock,
  isElse,
  removeBlock
} from '@/app/editor/prototype/blocks'
import type { ValueTarget } from '@/app/editor/prototype/values'
import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import panelTheme from '@/theme/prototype/panel'

import ActionValueField from './ActionValueField.vue'
import type { ActionReorder } from './useActionReorder'

/** The conditions a conditional tries in turn, each with the actions it plays when it is true. */
const { conditional, source, path, reorder } = defineProps<{
  conditional: PrototypeConditional
  source: SceneNode
  /** Where the conditional is among the interaction's actions. */
  path: ActionPath
  reorder: ActionReorder
}>()
const emit = defineEmits<{ change: [action: PrototypeConditional, gesture?: string] }>()
defineSlots<{
  /** An action inside a block, with what changes and removes it. */
  action(props: {
    action: PrototypeAction
    path: ActionPath
    change: (action: PrototypeAction, gesture?: string) => void
    remove: () => void
  }): unknown
}>()
const messages = useMessages('prototype')
const ui = tv(panelTheme)()

const blocks = computed(() => conditional.blocks)
const hasElse = computed(() => isElse(blocks.value, blocks.value.length - 1))
const label = (at: number) => {
  if (at === 0) return messages.value.conditionIf
  return isElse(blocks.value, at) ? messages.value.conditionElse : messages.value.conditionElseIf
}
const target = computed<ValueTarget>(() => ({
  name: messages.value.actionConditional,
  type: 'BOOLEAN',
  collectionId: ''
}))

function setBlocks(next: PrototypeBlock[], gesture?: string) {
  emit('change', { ...conditional, blocks: next }, gesture)
}
function changeBlock(at: number, patch: Partial<PrototypeBlock>, gesture?: string) {
  const changed = blocks.value.map((block, place) =>
    place === at ? { ...block, ...patch } : block
  )
  setBlocks(changed, gesture)
}
function setActions(at: number, actions: PrototypeAction[], gesture?: string) {
  changeBlock(at, { actions }, gesture)
}
</script>

<template>
  <div :class="ui.blocks()">
    <div
      v-for="(block, at) in blocks"
      :key="at"
      :ref="(element) => reorder.setupBlock(element, [...path, at])"
      :class="ui.block()"
      role="group"
      :aria-label="label(at)"
      data-test-id="action-block"
    >
      <div v-if="isElse(blocks, at)" :class="ui.blockHead()">
        <span>{{ label(at) }}</span>
        <IconButton
          :label="messages.removeCondition"
          data-test-id="action-block-remove"
          @click="setBlocks(removeBlock(blocks, at))"
        >
          <icon-lucide-minus class="size-3.5" />
        </IconButton>
      </div>
      <ActionValueField
        v-else
        :target="target"
        :value="block.condition"
        :label="label(at)"
        :source="source"
        condition
        @change="(condition) => changeBlock(at, { condition })"
      >
        <template v-if="canRemoveBlock(blocks, at)" #tools>
          <IconButton
            :label="messages.removeCondition"
            data-test-id="action-block-remove"
            @click="setBlocks(removeBlock(blocks, at))"
          >
            <icon-lucide-minus class="size-3.5" />
          </IconButton>
        </template>
      </ActionValueField>
      <div
        :class="ui.blockActions()"
        :data-dropping="reorder.dropAt([...path, at]) === 'into' || undefined"
      >
        <template v-for="(action, place) in block.actions" :key="place">
          <slot
            name="action"
            :action="action"
            :path="[...path, at, place]"
            :change="
              (changed: PrototypeAction, gesture?: string) =>
                setActions(at, block.actions.with(place, changed), gesture)
            "
            :remove="() => setActions(at, block.actions.toSpliced(place, 1))"
          />
        </template>
        <AppButton
          :aria-label="messages.addActionTo({ condition: label(at) })"
          data-test-id="action-block-add"
          @click="setActions(at, [...block.actions, { type: 'NONE' }])"
        >
          <icon-lucide-plus class="size-3.5" />
          {{ messages.addAction }}
        </AppButton>
      </div>
    </div>
    <div :class="ui.blockAdd()">
      <AppButton data-test-id="action-else-if-add" @click="setBlocks(addElseIf(blocks))">
        <icon-lucide-plus class="size-3.5" />
        {{ messages.addElseIf }}
      </AppButton>
      <AppButton v-if="!hasElse" data-test-id="action-else-add" @click="setBlocks(addElse(blocks))">
        <icon-lucide-plus class="size-3.5" />
        {{ messages.addElse }}
      </AppButton>
    </div>
  </div>
</template>
