<script setup lang="ts">
import RelativeTime from '@/components/date/RelativeTime.vue'

import { versionHistoryUI } from './ui'

/**
 * An entry on the history's timeline. A named version shows a ring, an automatic one a dot, as in
 * Figma; the line runs on to the next entry unless this is the last one.
 */
const {
  label,
  description = null,
  at = null,
  ring = false,
  selected = false,
  last = false
} = defineProps<{
  label: string
  description?: string | null
  /** When the version was made, for an entry whose label doesn't say it. */
  at?: string | null
  ring?: boolean
  selected?: boolean
  last?: boolean
}>()

const emit = defineEmits<{ select: [] }>()
defineSlots<{ actions?(): unknown }>()

const ui = versionHistoryUI()
</script>

<template>
  <li data-slot="version-list-item" :data-selected="selected || undefined" :class="ui.item()">
    <button
      type="button"
      :class="ui.itemButton()"
      :data-selected="selected || undefined"
      :aria-current="selected || undefined"
      @click="emit('select')"
    >
      <span :class="ui.marker()" aria-hidden="true">
        <span v-if="!last" :class="ui.line()" />
        <span :class="ring ? ui.ring() : ui.dot()" />
      </span>
      <span :class="ui.body()">
        <span :class="ui.title()">{{ label }}</span>
        <span v-if="description" :class="ui.description()">{{ description }}</span>
        <RelativeTime v-if="at" :at="at" :class="ui.time()" />
      </span>
    </button>
    <span v-if="$slots.actions" :class="ui.actions()"><slot name="actions" /></span>
  </li>
</template>
