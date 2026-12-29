<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { setEditorMode, useSimpleMode } from '@/app/editor/simple'
import { fileMentions, layerMentions, type Mention } from '@/app/editor/simple/mentions'
import simplePanelTheme from '@/theme/simple/panel'

/**
 * Names what the selected layers, or the file with nothing selected, have that the simple panel
 * does not show, with the way to see it.
 */
const store = useEditorStore()
const simple = useSimpleMode()
const messages = useMessages('simple')
const styles = tv(simplePanelTheme)()

const selected = useSceneComputed(() => store.getSelectedNodes().length)
const mentions = useSceneComputed((): Mention[] => {
  if (!simple.value) return []
  const nodes = store.getSelectedNodes()
  if (nodes.length === 0) {
    return fileMentions(store.graph, store.state.currentPageId, store.state.documentColorSpace)
  }
  // A deck keeps its Animate tab, which shows what moves on a slide.
  const animates = resolveEditorProfile(store.state).filmstrip
  return layerMentions(nodes).filter(({ kind }) => !animates || kind !== 'motion')
})

function mentionLabel({ kind, count }: Mention): string {
  const text = messages.value[kind]
  return typeof text === 'string' ? text : text(count)
}

const line = computed(() => {
  const things = mentions.value.map(mentionLabel).join(', ')
  if (selected.value === 0) return messages.value.alsoInFile({ things })
  return selected.value === 1
    ? messages.value.alsoOnLayer({ things })
    : messages.value.alsoOnLayers({ things })
})
</script>

<template>
  <p v-if="mentions.length > 0" data-test-id="simple-foot-line" :class="styles.foot()">
    {{ line }}
    <button
      type="button"
      data-test-id="simple-foot-show-everything"
      :class="styles.link()"
      @click="setEditorMode('full')"
    >
      {{ messages.showEverything }}
    </button>
  </p>
</template>
