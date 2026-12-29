<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, ref } from 'vue'

import { keyNames, pressedKeyCodes } from '@open-pencil/core/prototype'
import type { SceneNode } from '@open-pencil/scene-graph'
import {
  everyAction,
  POINTER_TRIGGERS,
  type PrototypeAction,
  type PrototypeInteraction,
  type PrototypeTrigger
} from '@open-pencil/scene-graph/prototype'

import { isGuestBoard } from '@/app/collab/hosting/boards'
import { useEditorStore } from '@/app/editor/active-store'
import { TRIGGER_TYPES, usePrototypeLabels } from '@/app/editor/prototype/labels'
import { moveAction } from '@/app/editor/prototype/reorder'
import NumberField from '@/components/inputs/NumberField.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import panelTheme from '@/theme/prototype/panel'

import ActionFields from './ActionFields.vue'
import { useActionReorder } from './useActionReorder'

/** What starts an interaction, and what it then does, one action after another. */
const { nodeIds, source, interaction, index } = defineProps<{
  nodeIds: string[]
  /** The first of the layers, whose screen decides where links can go. */
  source: SceneNode
  interaction: PrototypeInteraction
  index: number
}>()
const store = useEditorStore()
const { messages, triggers } = usePrototypeLabels()
const ui = tv(panelTheme)()

function edit(change: (current: PrototypeInteraction) => PrototypeInteraction, gesture?: string) {
  store.updateInteraction(nodeIds, index, change, gesture)
}
const setTrigger = (trigger: PrototypeTrigger) => edit((current) => ({ ...current, trigger }))
const setActions = (change: (actions: PrototypeAction[]) => PrototypeAction[], gesture?: string) =>
  edit((current) => ({ ...current, actions: change(current.actions) }), gesture)

/** The seconds Figma waits when After delay is chosen. */
const DEFAULT_DELAY = 0.8
/** The triggers that may wait before they act. */
const DELAYED: ReadonlySet<PrototypeTrigger['type']> = new Set([
  'AFTER_TIMEOUT',
  'MOUSE_ENTER',
  'MOUSE_LEAVE',
  'MOUSE_DOWN',
  'MOUSE_UP'
])

const triggerOptions = computed(() => {
  const types: PrototypeTrigger['type'][] =
    interaction.trigger.type === 'OTHER' ? ['OTHER', ...TRIGGER_TYPES] : [...TRIGGER_TYPES]
  return types.map((value) => ({ value, label: triggers.value[value] }))
})
/** Another trigger would open the address in a way its host has not allowed. */
const keepsTrigger = computed(
  () =>
    isGuestBoard(store) && [...everyAction(interaction.actions)].some(({ type }) => type === 'URL')
)
const triggerType = computed({
  get: () => interaction.trigger.type,
  set: (type) => {
    const pointer = POINTER_TRIGGERS.find((candidate) => candidate === type)
    if (pointer) setTrigger({ type: pointer })
    else if (type === 'ON_KEY_DOWN') setTrigger({ type, keyCodes: [] })
    else if (type === 'AFTER_TIMEOUT') setTrigger({ type, delay: DEFAULT_DELAY })
  }
})

const delayMs = computed(() => {
  const { trigger } = interaction
  const seconds = 'delay' in trigger ? trigger.delay : undefined
  return Math.round((seconds ?? 0) * 1000)
})
function setDelay(ms: number) {
  const { trigger } = interaction
  if (trigger.type === 'ON_KEY_DOWN' || trigger.type === 'OTHER') return
  setTrigger({ ...trigger, delay: Math.max(0, ms) / 1000 })
}

/** While the Keys field listens, the next keys pressed are the ones that start the interaction. */
const listening = ref(false)
const keys = computed(() => {
  if (listening.value) return messages.value.pressKeys
  const { trigger } = interaction
  if (trigger.type !== 'ON_KEY_DOWN' || trigger.keyCodes.length === 0) return messages.value.noKeys
  return keyNames(trigger.keyCodes).join(' ')
})
function takeKeys(event: KeyboardEvent) {
  if (!listening.value) return
  event.preventDefault()
  event.stopPropagation()
  const keyCodes = pressedKeyCodes(event)
  if (!keyCodes) return
  listening.value = false
  setTrigger({ type: 'ON_KEY_DOWN', keyCodes })
}

/** Changes one action; the changes of one gesture, such as a color picker's drag, undo together. */
function changeAction(at: number, action: PrototypeAction, gesture?: string) {
  setActions(
    (actions) => actions.map((current, place) => (place === at ? action : current)),
    gesture
  )
}

const reorder = useActionReorder(
  () => interaction.actions,
  (from, to) => {
    const moved = moveAction(interaction.actions, from, to)
    if (moved) setActions((actions) => moveAction(actions, from, to)?.actions ?? actions)
    return moved?.path
  }
)
</script>

<template>
  <PanelFieldGroup :label="messages.trigger">
    <AppSelect
      v-model="triggerType"
      :label="messages.trigger"
      :options="triggerOptions"
      :disabled="keepsTrigger"
      data-property="interaction-trigger"
    />
  </PanelFieldGroup>
  <PanelFieldGroup v-if="triggerType === 'ON_KEY_DOWN'" :label="messages.keys">
    <button
      type="button"
      :class="ui.keys()"
      :aria-label="`${messages.keys}: ${keys}`"
      :data-listening="listening || undefined"
      data-property="interaction-keys"
      @click="listening = true"
      @blur="listening = false"
      @keydown="takeKeys"
    >
      {{ keys }}
    </button>
  </PanelFieldGroup>
  <PanelFieldGroup v-if="DELAYED.has(triggerType)" :label="messages.delay">
    <NumberField
      :model-value="delayMs"
      :min="0"
      :step="100"
      suffix="ms"
      :aria-label="messages.delay"
      data-property="interaction-delay"
      @commit="setDelay"
    >
      <template #icon><icon-lucide-timer class="size-3.5" /></template>
    </NumberField>
  </PanelFieldGroup>

  <ActionFields
    v-for="(action, at) in interaction.actions"
    :key="at"
    :action="action"
    :source="source"
    :path="[at]"
    :reorder="reorder"
    :removable="interaction.actions.length > 1"
    @change="(changed, gesture) => changeAction(at, changed, gesture)"
    @remove="setActions((actions) => actions.filter((_, place) => place !== at))"
  />
  <AppButton
    data-test-id="action-add"
    @click="setActions((actions) => [...actions, { type: 'NONE' }])"
  >
    <icon-lucide-plus class="size-3.5" />
    {{ messages.addAction }}
  </AppButton>
</template>
