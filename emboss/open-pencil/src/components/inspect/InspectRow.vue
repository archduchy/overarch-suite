<script setup lang="ts">
import { tv } from 'tailwind-variants'

import { useMessages } from '@open-pencil/vue/i18n'

import AppCopyButton from '@/components/ui/button/AppCopyButton.vue'
import theme from '@/theme/inspect'

/** One value of the inspected layer, with a button that copies it. */
const { name, value, copy } = defineProps<{
  name: string
  value: string
  /** What is copied when it is not the value as shown; null when there is nothing to copy. */
  copy?: string | null
}>()
defineSlots<{ leading?(): unknown }>()

const messages = useMessages('dev-mode')
const styles = tv(theme)()
</script>

<template>
  <div :class="styles.row()" data-slot="inspect-row">
    <slot name="leading" />
    <span :class="styles.name()">{{ name }}</span>
    <span :class="styles.value()">{{ value }}</span>
    <AppCopyButton
      v-if="copy !== null"
      icon
      :value="copy ?? value"
      :label="messages.copyValue({ property: name })"
      :copied-label="messages.copied"
      :class="styles.copy()"
    />
  </div>
</template>
