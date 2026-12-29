<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, ref, watch } from 'vue'

import type { Easing, SceneNode, Variable, VariableValue } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { isEasing } from '@open-pencil/scene-graph/variables'
import { randomHex } from '@open-pencil/std/random'
import { motionControl } from '@open-pencil/vue/controls/motion'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'
import { blurTarget } from '@open-pencil/vue/shared/dom-events'

import { useEditorStore } from '@/app/editor/active-store'
import {
  actionValueFormula,
  startingValue,
  valueOnLayer,
  type ValueTarget
} from '@/app/editor/prototype/values'
import ColorInput from '@/components/ColorPicker/ColorInput.vue'
import MotionFields from '@/components/inputs/MotionFields.vue'
import { VariablePicker } from '@/components/ui/binding'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import TokenValueEditor from '@/components/variables/TokenValueEditor.vue'
import panelTheme from '@/theme/prototype/panel'

/**
 * A value an action works out when it plays: one written as it is, a variable's, or a formula. It
 * edits in the variable editor's fields, so both read and take the same.
 */
const {
  target,
  value,
  label,
  source,
  condition = false
} = defineProps<{
  /** The variable's type, and its unit, which numbers are typed in. */
  target: ValueTarget & Partial<Pick<Variable, 'id' | 'unit' | 'scopes'>>
  value: VariableValue | null
  label: string
  /** The layer the action is on, whose modes the values shown are in. */
  source: SceneNode
  /** A condition is always written as a formula. */
  condition?: boolean
}>()
const emit = defineEmits<{ change: [value: VariableValue, gesture?: string] }>()
const store = useEditorStore()
const messages = useMessages('prototype')
const ui = tv(panelTheme)()

/** The one mode the variable below has. */
const MODE = 'value'
/** The value as a variable's, which is what the value editor edits. */
const variable = computed(() => {
  const valuesByMode: Variable['valuesByMode'] = value === null ? {} : { [MODE]: value }
  return {
    ...target,
    id: target.id ?? 'condition',
    description: '',
    hiddenFromPublishing: false,
    valuesByMode
  }
})
const editing = useSceneComputed(() => actionValueFormula(store.graph, source.id, target))

/** Whether it is a value the fields can only keep, such as a function they do not know. */
const kept = computed(
  () =>
    typeof value === 'object' &&
    value !== null &&
    'expression' in value &&
    value.expression !== 'FORMULA'
)
/** An easing or a duration, whose field has no way to be empty. */
const moves = computed(() => target.type === 'EASING' || target.type === 'TIMING')
function setAnother() {
  emit('change', startingValue(store.graph, source.id, variable.value))
}

const motion = useSceneComputed(() => {
  const aliasId =
    typeof value === 'object' && value && 'aliasId' in value ? value.aliasId : undefined
  return motionControl(store.graph, {
    duration: typeof value === 'number' ? value : 0,
    easing: value !== null && isEasing(value) ? value : { easing: 'LINEAR' },
    durationVariableId: aliasId,
    easingVariableId: aliasId
  })
})
function setMotion({ duration, easing }: { duration?: number; easing?: Easing }) {
  const next = target.type === 'EASING' ? easing : duration
  if (next !== undefined) emit('change', next)
}
/** Lets the value follow a variable, or with null be what that variable comes to now. */
function bind(aliasId: string | null) {
  if (aliasId !== null) emit('change', { aliasId })
  else if (value !== null)
    emit(
      'change',
      valueOnLayer(store.graph, source.id, value) ??
        startingValue(store.graph, source.id, variable.value)
    )
}

const color = computed<Color | null>(() =>
  typeof value === 'object' && value !== null && 'r' in value ? value : null
)
/** One picker session is one undo step, however many colors it passes through. */
const colorGesture = ref<string>()
function setPickerOpen(open: boolean) {
  colorGesture.value = open ? `action-color:${source.id}:${randomHex(8)}` : undefined
}

const text = ref('')
watch(
  () => value,
  (next) => (text.value = typeof next === 'string' ? next : ''),
  { immediate: true }
)
function commitText() {
  if (text.value !== value) emit('change', text.value)
}
</script>

<template>
  <PanelFieldGroup v-if="kept || (moves && value === null)" :label="label">
    <p :class="ui.hint()">{{ kept ? messages.keptValue : messages.noValue }}</p>
    <AppButton data-test-id="action-value-set" @click="setAnother">
      {{ messages.setValue }}
    </AppButton>
    <slot name="tools" />
  </PanelFieldGroup>
  <PanelFieldGroup v-else-if="moves" :label="label">
    <MotionFields
      :motion="motion"
      :duration="target.type === 'TIMING'"
      :easing="target.type === 'EASING'"
      :duration-label="label"
      :easing-label="label"
      name="action-value"
      @set="setMotion"
      @bind="(_, variableId) => bind(variableId)"
    />
  </PanelFieldGroup>
  <TokenValueEditor
    v-else
    :variable="variable"
    :mode-id="MODE"
    :label="label"
    :candidates="editing.candidates"
    :formula="editing.formula"
    :formula-only="condition"
    data-test-id="action-value"
    @apply="emit('change', $event)"
  >
    <template #control="{ picker }">
      <ColorInput
        v-if="color"
        :color="color"
        editable
        @update="emit('change', $event, colorGesture)"
        @open-change="setPickerOpen"
      >
        <template #binding><VariablePicker v-bind="picker" /></template>
      </ColorInput>
      <AppInput
        v-else
        v-model="text"
        class="min-w-0 flex-1"
        tone="panel"
        size="xs"
        :aria-label="label"
        data-property="action-text"
        @change="commitText"
        @enter="blurTarget"
      >
        <template #trailing><VariablePicker v-bind="picker" /></template>
      </AppInput>
    </template>
    <template #tools><slot name="tools" /></template>
  </TokenValueEditor>
</template>
