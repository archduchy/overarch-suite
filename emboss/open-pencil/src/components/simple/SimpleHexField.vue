<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, useId } from 'vue'

import { colorToHexRaw, tryParseColor } from '@open-pencil/scene-graph/color'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { useMessages } from '@open-pencil/vue/i18n'
import { blurTarget } from '@open-pencil/vue/shared/dom-events'

import simplePaintTheme from '@/theme/simple/paint'

/**
 * A color's hex value within its picker. The full panel has it in the paint's row, which in the
 * simple one says what a click does.
 */
const { color } = defineProps<{ color: Color }>()
const emit = defineEmits<{ update: [color: Color] }>()

const messages = useMessages('simple')
const styles = tv(simplePaintTheme)()
const id = useId()
const hex = computed(() => colorToHexRaw(color))

/** A typed hex keeps the color's opacity; one that is not a color puts the field back. */
function setHex(event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  const parsed = tryParseColor(`#${input.value.trim().replace(/^#/, '')}`)
  if (parsed) emit('update', { ...parsed, a: color.a })
  else input.value = hex.value
}
</script>

<template>
  <div :class="styles.row()">
    <label :for="id" :class="styles.label()">{{ messages.hex }}</label>
    <input
      :id="id"
      dir="ltr"
      data-test-id="simple-hex"
      :class="styles.hexInput()"
      :value="hex"
      maxlength="7"
      spellcheck="false"
      autocomplete="off"
      @change="setHex"
      @keydown.enter="blurTarget"
    />
  </div>
</template>
