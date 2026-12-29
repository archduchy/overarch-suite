<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import { useMessages } from '@open-pencil/vue/i18n'

import theme from '@/theme/inspect'

/** The layer's box from outside in: the weight of its stroke, its padding, and its size. */
const { node } = defineProps<{ node: SceneNode }>()

const messages = useMessages('dev-mode')
const styles = tv(theme)()
const SIDES = ['top', 'right', 'bottom', 'left'] as const
type Box = Record<(typeof SIDES)[number], number>

const rounded = (value: number) => String(Math.round(value * 100) / 100)

const stroke = computed<Box>(() => {
  const drawn = node.strokes.find((paint) => paint.visible)
  if (!drawn) return { top: 0, right: 0, bottom: 0, left: 0 }
  if (!node.independentStrokeWeights) {
    const { weight } = drawn
    return { top: weight, right: weight, bottom: weight, left: weight }
  }
  return {
    top: node.borderTopWeight,
    right: node.borderRightWeight,
    bottom: node.borderBottomWeight,
    left: node.borderLeftWeight
  }
})
const padding = computed<Box>(() =>
  node.layoutMode === 'NONE'
    ? { top: 0, right: 0, bottom: 0, left: 0 }
    : {
        top: node.paddingTop,
        right: node.paddingRight,
        bottom: node.paddingBottom,
        left: node.paddingLeft
      }
)
const shown = (value: number) => (value === 0 ? '–' : rounded(value))
</script>

<template>
  <div dir="ltr" :class="styles.border()" data-test-id="inspect-box-model">
    <span
      v-for="side in SIDES"
      :key="`stroke-${side}`"
      :class="styles.side()"
      :data-side="side"
      :aria-label="`${messages.strokeWeight}: ${rounded(stroke[side])}`"
      role="img"
    >
      {{ shown(stroke[side]) }}
    </span>
    <div :class="styles.padding()">
      <span
        v-for="side in SIDES"
        :key="`padding-${side}`"
        :class="styles.side()"
        :data-side="side"
        :aria-label="`${messages.padding}: ${rounded(padding[side])}`"
        role="img"
      >
        {{ shown(padding[side]) }}
      </span>
      <span :class="styles.size()" data-test-id="inspect-size">
        {{ rounded(node.width) }} × {{ rounded(node.height) }}
      </span>
    </div>
  </div>
</template>
