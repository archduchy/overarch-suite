<script setup lang="ts">
import { computed } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  SCROLL_BEHAVIORS,
  SCROLL_DIRECTIONS,
  type ScrollBehavior,
  type ScrollDirection
} from '@open-pencil/scene-graph/prototype'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

/** How frames scroll what overflows them, and what layers do as the frame around them scrolls. */
const { frames, layers } = defineProps<{ frames: SceneNode[]; layers: SceneNode[] }>()
const store = useEditorStore()
const messages = useMessages('prototype')
const panels = useMessages('panels')

const ids = (nodes: SceneNode[]) => nodes.map(({ id }) => id)
/** The value all the layers share, or none, which the menu shows as mixed. */
function shared<T extends string>(values: T[]): T | '' {
  return values.every((value) => value === values[0]) ? (values.at(0) ?? '') : ''
}

const overflowLabels = computed<Record<ScrollDirection, string>>(() => ({
  NONE: messages.value.overflowNone,
  HORIZONTAL: messages.value.overflowHorizontal,
  VERTICAL: messages.value.overflowVertical,
  BOTH: messages.value.overflowBoth
}))
const overflowOptions = computed(() =>
  SCROLL_DIRECTIONS.map((value) => ({ value, label: overflowLabels.value[value] }))
)
const overflow = computed({
  get: (): ScrollDirection | '' => shared(frames.map((node) => node.scrollDirection)),
  set: (value) => value && store.setScrollDirection(ids(frames), value)
})

const behaviorLabels = computed<Record<ScrollBehavior, string>>(() => ({
  SCROLLS: messages.value.scrolls,
  FIXED: messages.value.fixed,
  STICKY: messages.value.sticky
}))
const behaviorOptions = computed(() =>
  SCROLL_BEHAVIORS.map((value) => ({ value, label: behaviorLabels.value[value] }))
)
const behavior = computed({
  get: (): ScrollBehavior | '' => shared(layers.map((node) => node.scrollBehavior)),
  set: (value) => value && store.setScrollBehavior(ids(layers), value)
})
</script>

<template>
  <PanelSection section="scroll" :label="messages.scrollBehavior" data-test-id="prototype-scroll">
    <div class="flex flex-col gap-2">
      <PanelFieldGroup v-if="layers.length > 0" :label="messages.position">
        <AppSelect
          v-model="behavior"
          :label="messages.position"
          :options="behaviorOptions"
          :placeholder="panels.mixed"
          data-property="scroll-position"
        />
      </PanelFieldGroup>
      <PanelFieldGroup v-if="frames.length > 0" :label="messages.overflow">
        <AppSelect
          v-model="overflow"
          :label="messages.overflow"
          :options="overflowOptions"
          :placeholder="panels.mixed"
          data-property="scroll-overflow"
        />
      </PanelFieldGroup>
    </div>
  </PanelSection>
</template>
