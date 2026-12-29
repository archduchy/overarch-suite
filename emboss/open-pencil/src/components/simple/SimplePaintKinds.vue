<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { nextTick, useTemplateRef, watch } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { usePaintKindNames, type PaintKind } from '@/app/editor/simple/kinds'
import simplePaintTheme from '@/theme/simple/paint'

/** Kinds of paint by their names, the paint's own one pressed. */
const {
  kinds,
  current,
  followFocus = false
} = defineProps<{
  kinds: readonly PaintKind[]
  current: PaintKind
  /** Takes the focus along when the paint's kind changes under it, as one chosen behind More does. */
  followFocus?: boolean
}>()
const emit = defineEmits<{ choose: [kind: PaintKind] }>()

const messages = useMessages('simple')
const styles = tv(simplePaintTheme)()
const root = useTemplateRef('root')

const labels = usePaintKindNames()

/** The pressed button of More leaves with it; the focus then goes to the same kind up here. */
watch(
  () => current,
  async () => {
    if (!followFocus) return
    await nextTick()
    const focused = document.activeElement
    if (focused && focused !== document.body && !focused.matches('[data-picker-content]')) return
    root.value?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus()
  }
)
</script>

<template>
  <div ref="root" role="group" :aria-label="messages.fillWith" :class="styles.kinds()">
    <button
      v-for="kind in kinds"
      :key="kind"
      type="button"
      :aria-pressed="kind === current"
      :class="styles.kind()"
      :data-paint-kind="kind"
      @click="emit('choose', kind)"
    >
      {{ labels[kind] }}
    </button>
  </div>
</template>
