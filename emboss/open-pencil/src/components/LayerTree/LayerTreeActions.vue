<script setup lang="ts">
import { useMessages } from '@open-pencil/vue/i18n'
import type { LayerNode } from '@open-pencil/vue/primitives/LayerTree'

import Tip from '../ui/overlay/Tip.vue'

const { node, ui } = defineProps<{
  node: LayerNode
  ui: { actions: string; action: string; lockIcon: string; visibilityIcon: string }
}>()

const emit = defineEmits<{
  toggleLock: []
  toggleVisibility: []
}>()

const t = useMessages('menu')

// The buttons are draggable, so that pulling from one down its column (`useActionSweep`) never
// picks up the row, which the browser would drag; a drag of the button itself is turned down.
</script>

<template>
  <span
    data-slot="actions"
    :data-persistent="node.locked || !node.visible || undefined"
    :class="ui.actions"
  >
    <Tip :label="node.locked ? t.unlock : t.lock">
      <button
        type="button"
        data-slot="action"
        :aria-label="node.locked ? t.unlock : t.lock"
        :class="ui.action"
        data-layer-action="lock"
        draggable="true"
        @dragstart.prevent.stop
        @pointerdown.stop
        @click.stop="emit('toggleLock')"
        @dblclick.stop
      >
        <icon-lucide-lock v-if="node.locked" data-slot="action-icon" :class="ui.lockIcon" />
        <icon-lucide-unlock v-else data-slot="action-icon" :class="ui.lockIcon" />
      </button>
    </Tip>
    <Tip :label="node.visible ? t.hide : t.show">
      <button
        type="button"
        data-slot="action"
        :aria-label="node.visible ? t.hide : t.show"
        :class="ui.action"
        data-layer-action="visibility"
        draggable="true"
        @dragstart.prevent.stop
        @pointerdown.stop
        @click.stop="emit('toggleVisibility')"
        @dblclick.stop
      >
        <icon-lucide-eye-off
          v-if="!node.visible"
          data-slot="action-icon"
          :class="ui.visibilityIcon"
        />
        <icon-lucide-eye v-else data-slot="action-icon" :class="ui.visibilityIcon" />
      </button>
    </Tip>
  </span>
</template>
