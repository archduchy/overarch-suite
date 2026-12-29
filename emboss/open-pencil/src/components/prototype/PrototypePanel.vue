<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, onBeforeUnmount, watch } from 'vue'

import { canInteract, canScroll, resolveEditorProfile } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { isScreen } from '@open-pencil/scene-graph/prototype'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { openInteraction } from '@/app/editor/prototype/open'
import panelTheme from '@/theme/prototype/panel'

import DeviceSection from './DeviceSection.vue'
import FlowsSection from './FlowsSection.vue'
import FlowStartSection from './FlowStartSection.vue'
import InteractionsSection from './InteractionsSection.vue'
import ScrollSection from './ScrollSection.vue'

/**
 * How the design behaves when it is played: the page's device and flows while nothing is selected,
 * else what the selected layers do, where flows start, and how frames scroll.
 */
const store = useEditorStore()
const ui = tv(panelTheme)()

const nodes = useSceneComputed<SceneNode[]>(() =>
  [...store.state.selectedIds].flatMap((id) => {
    const node = store.graph.getNode(id)
    return node && canInteract(node) ? [node] : []
  })
)
const screens = useSceneComputed(() => nodes.value.filter((node) => isScreen(store.graph, node)))
const scrolling = computed(() => nodes.value.filter(canScroll))
/** The layers a frame holds, which move or stay as it scrolls. */
const placed = useSceneComputed(() =>
  nodes.value.filter((node) => {
    const parent = node.parentId ? store.graph.getNode(node.parentId) : undefined
    return !!parent && canScroll(parent)
  })
)
const edits = computed(() => resolveEditorProfile(store.state).edits)

// Details stay open only beside the layer they belong to.
const open = openInteraction(store)
watch(
  () => store.state.selectedIds,
  (selected) => {
    if (open.value && !selected.has(open.value.nodeId)) open.value = null
  }
)
onBeforeUnmount(() => {
  open.value = null
})
</script>

<template>
  <!-- A document that cannot change shows what is set, and its flows still play. -->
  <div :class="ui.root()" data-test-id="prototype-panel">
    <template v-if="nodes.length === 0">
      <DeviceSection :inert="!edits" />
      <FlowsSection :edits="edits" />
    </template>
    <div v-else :inert="!edits">
      <FlowStartSection v-if="screens.length > 0" :screens="screens" />
      <InteractionsSection :nodes="nodes" />
      <ScrollSection
        v-if="scrolling.length > 0 || placed.length > 0"
        :frames="scrolling"
        :layers="placed"
      />
    </div>
  </div>
</template>
