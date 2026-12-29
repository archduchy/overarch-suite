<script setup lang="ts">
import { computed } from 'vue'

import type { Effect, Fill, SceneNode } from '@open-pencil/scene-graph'
import { colorToCSS } from '@open-pencil/scene-graph/color'

import { useEditorStore } from '@/app/editor/active-store'
import FillSwatch from '@/components/ui/paint/FillSwatch.vue'

/** A style at a glance: its paints, its letterforms, its shadows, or its guides' pattern. */
const { styleNode } = defineProps<{ styleNode: SceneNode }>()
const store = useEditorStore()

/** The paints as they show, a colour bound to a variable in the variable's. */
const fills = computed<Fill[]>(() =>
  styleNode.fills.flatMap((fill, index) => {
    if (!fill.visible) return []
    const variableId = styleNode.boundVariables[`fills/${index}/color`]
    const color = variableId && store.resolveColorVariable(variableId)
    return [color ? { ...fill, color } : fill]
  })
)

/** A shadow of the preview's size: its offset and blur scaled to a few pixels. */
function shadow(effect: Effect): string[] {
  const inner = effect.type === 'INNER_SHADOW'
  if (!effect.visible || (!inner && effect.type !== 'DROP_SHADOW')) return []
  const largest = Math.max(Math.abs(effect.offset.x), Math.abs(effect.offset.y), effect.radius, 4)
  const px = (value: number) => `${((value / largest) * 4).toFixed(1)}px`
  const lengths = [effect.offset.x, effect.offset.y, effect.radius].map(px).join(' ')
  return [`${inner ? 'inset ' : ''}${lengths} ${colorToCSS(effect.color)}`]
}
const shadows = computed(() => styleNode.effects.flatMap(shadow).join(', '))
const letters = computed(() => ({
  fontFamily: `'${styleNode.fontFamily}', sans-serif`,
  fontWeight: styleNode.fontWeight,
  fontStyle: styleNode.italic ? 'italic' : undefined
}))
const guide = computed(() => styleNode.layoutGrids.at(0)?.pattern)
</script>

<template>
  <span
    class="relative flex size-4 shrink-0 items-center justify-center text-muted"
    aria-hidden="true"
    :data-style-preview="styleNode.sharedStyleType"
  >
    <template v-if="styleNode.sharedStyleType === 'FILL'">
      <FillSwatch
        v-for="(fill, index) in fills"
        :key="index"
        :fill="fill"
        class="absolute inset-0 size-4"
        :ui="{ root: index > 0 ? 'bg-none' : undefined }"
        :style="{ opacity: fill.opacity }"
      />
    </template>
    <span
      v-else-if="styleNode.sharedStyleType === 'TEXT'"
      dir="ltr"
      class="text-xs leading-none text-surface"
      :style="letters"
      >Ag</span
    >
    <template v-else-if="styleNode.sharedStyleType === 'EFFECT'">
      <span
        v-if="shadows"
        class="size-3 rounded-sm border border-border bg-white"
        :style="{ boxShadow: shadows }"
      />
      <icon-lucide-droplet v-else class="size-3.5" />
    </template>
    <template v-else>
      <icon-lucide-columns-3 v-if="guide === 'COLUMNS'" class="size-3.5" />
      <icon-lucide-rows-3 v-else-if="guide === 'ROWS'" class="size-3.5" />
      <icon-lucide-layout-grid v-else class="size-3.5" />
    </template>
  </span>
</template>
