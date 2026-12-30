<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'
import IconSquare from '~icons/lucide/square'
import IconIntersect from '~icons/lucide/squares-intersect'
import IconSubtract from '~icons/lucide/squares-subtract'
import IconUnite from '~icons/lucide/squares-unite'

import type { Combine } from '@open-pencil/pixels'
import { useMessages } from '@open-pencil/vue/i18n'

import { pictureSettings } from '@/app/editor/picture-mode/settings'
import type { PictureTool } from '@/app/editor/picture-mode/tools'
import SegmentedControl from '@/components/ui/select/SegmentedControl.vue'
import paintingTheme from '@/theme/painting'

import PictureModeMore from './PictureModeMore.vue'
import PictureModeNumber from './PictureModeNumber.vue'
import PictureModeSwitch from './PictureModeSwitch.vue'

/** The tools that select: how what they draw joins the selection, and how its edge is. */
const { tool } = defineProps<{ tool: PictureTool }>()
const messages = useMessages('painting')
const styles = tv(paintingTheme)()
const settings = pictureSettings.select
const byColor = computed(() => tool === 'wand' || tool === 'range')

const ICONS = {
  replace: IconSquare,
  add: IconUnite,
  subtract: IconSubtract,
  intersect: IconIntersect
} satisfies Record<Combine, unknown>
const options = computed<{ value: Combine; label: string }[]>(() => [
  { value: 'replace', label: messages.value.replaceSelection },
  { value: 'add', label: messages.value.addSelection },
  { value: 'subtract', label: messages.value.subtractSelection },
  { value: 'intersect', label: messages.value.intersectSelection }
])
</script>

<template>
  <SegmentedControl
    v-model="settings.combine"
    :options="options"
    :label="messages.selectionMode"
    tooltips
    data-test-id="picture-option-combine"
  >
    <template #option="{ option }">
      <component :is="ICONS[option.value]" class="size-3.5" />
    </template>
  </SegmentedControl>
  <PictureModeNumber
    v-if="byColor"
    v-model="settings.tolerance"
    :max="255"
    :label="messages.tolerance"
    :class="styles.number()"
    data-test-id="picture-option-tolerance"
  />
  <PictureModeMore>
    <PictureModeNumber
      v-model="settings.feather"
      :max="250"
      :label="messages.feather"
      data-test-id="picture-option-feather"
    />
    <PictureModeSwitch
      v-if="tool !== 'range'"
      v-model="settings.soft"
      :label="messages.softEdge"
      data-test-id="picture-option-soft"
    />
    <PictureModeSwitch
      v-if="tool === 'wand'"
      v-model="settings.contiguous"
      :label="messages.contiguous"
      data-test-id="picture-option-contiguous"
    />
  </PictureModeMore>
</template>
