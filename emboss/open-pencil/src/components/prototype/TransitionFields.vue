<script setup lang="ts">
import { computed } from 'vue'

import type { PrototypeLink, PrototypeTransition } from '@open-pencil/scene-graph/prototype'
import {
  SLIDE_TRANSITION_KINDS,
  transitionDirection,
  transitionKind,
  transitionStyle,
  type MotionDirection,
  type SlideTransitionKind
} from '@open-pencil/scene-graph/slides'
import { bindMotion, motionControl, setMotion } from '@open-pencil/vue/controls/motion'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { usePrototypeLabels } from '@/app/editor/prototype/labels'
import MotionFields from '@/components/inputs/MotionFields.vue'
import AnimateDirection from '@/components/slides/animate/AnimateDirection.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

/** How a link moves to where it goes: its animation, which way, how long, and its easing. */
const { link } = defineProps<{ link: PrototypeLink }>()
const emit = defineEmits<{ change: [link: PrototypeLink] }>()
const store = useEditorStore()
const { messages, animations } = usePrototypeLabels()

function edit(change: (current: PrototypeTransition) => PrototypeTransition) {
  emit('change', { ...link, transition: change(link.transition) })
}

/** The animations a variant can change with; a screen's others move it from a side. */
const IN_PLACE: readonly SlideTransitionKind[] = ['NONE', 'DISSOLVE', 'SMART_ANIMATE']
type Animation = SlideTransitionKind | 'SCROLL'

const options = computed(() => {
  if (link.navigation === 'SCROLL_TO')
    return [
      { value: 'NONE' as Animation, label: animations.value.NONE },
      { value: 'SCROLL' as Animation, label: messages.value.animationScroll }
    ]
  const kinds = link.navigation === 'CHANGE_TO' ? IN_PLACE : SLIDE_TRANSITION_KINDS
  return kinds.map((kind) => ({ value: kind as Animation, label: animations.value[kind] }))
})
const kind = computed({
  get: (): Animation =>
    link.transition.style === 'SCROLL_ANIMATE' ? 'SCROLL' : transitionKind(link.transition.style),
  set: (next) =>
    edit((current) => ({
      ...current,
      style: next === 'SCROLL' ? 'SCROLL_ANIMATE' : transitionStyle(next, direction.value ?? 'LEFT')
    }))
})
const direction = computed(() =>
  link.transition.style === 'SCROLL_ANIMATE' ? null : transitionDirection(link.transition.style)
)
function setDirection(next: MotionDirection) {
  if (kind.value === 'SCROLL') return
  const style = transitionStyle(kind.value, next)
  edit((current) => ({ ...current, style }))
}
const motion = useSceneComputed(() => motionControl(store.graph, link.transition))
</script>

<template>
  <PanelFieldGroup :label="messages.animation">
    <AppSelect
      v-model="kind"
      :label="messages.animation"
      :options="options"
      data-property="action-animation"
    />
  </PanelFieldGroup>
  <PanelFieldGroup v-if="direction" :label="messages.direction">
    <AnimateDirection :direction="direction" name="action-direction" @update="setDirection" />
  </PanelFieldGroup>
  <div v-if="kind !== 'NONE'" class="flex flex-col gap-1.5">
    <MotionFields
      :motion="motion"
      :duration-label="messages.duration"
      :easing-label="messages.easing"
      name="action"
      @set="(patch) => edit((current) => setMotion(current, patch))"
      @bind="
        (field, variableId) =>
          edit((current) => bindMotion(store.graph, current, field, variableId))
      "
    />
  </div>
</template>
