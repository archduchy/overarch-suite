<script setup lang="ts">
import { computed, useSlots } from 'vue'

import AppDialogBody from './AppDialogBody.vue'
import AppDialogFooter from './AppDialogFooter.vue'
import AppDialogHeader from './AppDialogHeader.vue'
import AppDialogRoot from './AppDialogRoot.vue'
import { describedDialog, type DialogUI, type DialogVariants } from './ui'

const {
  heading,
  description,
  closeLabel,
  showClose = true,
  size = 'md',
  height = 'auto',
  ui
} = defineProps<{
  heading?: string
  description?: string
  closeLabel?: string
  showClose?: boolean
  size?: DialogVariants['size']
  height?: DialogVariants['height']
  ui?: DialogUI
}>()

defineOptions({ inheritAttrs: false })
const open = defineModel<boolean>('open', { default: false })
const slots = useSlots()
const hasHeader = computed(() =>
  Boolean(heading || description || slots.header || slots.title || slots.description)
)
/** A header of the caller's own may hold a description. */
const described = computed(() => Boolean(description || slots.description || slots.header))
</script>

<template>
  <AppDialogRoot
    v-bind="{ ...describedDialog(described), ...$attrs }"
    v-model:open="open"
    :size="size"
    :height="height"
    :ui="ui"
  >
    <slot v-if="slots.header" name="header" />
    <AppDialogHeader
      v-else-if="hasHeader"
      :heading="heading ?? ''"
      :description="description"
      :close-label="closeLabel"
      :show-close="showClose"
      :ui="ui"
    >
      <template #title><slot name="title" /></template>
      <template #description><slot name="description" /></template>
      <template #actions><slot name="header-actions" /></template>
      <template #close-icon><slot name="close-icon" /></template>
    </AppDialogHeader>
    <AppDialogBody v-if="$slots.default" :ui="ui"><slot /></AppDialogBody>
    <AppDialogFooter v-if="$slots.footer" :ui="ui">
      <template v-if="$slots['footer-start']" #start><slot name="footer-start" /></template>
      <slot name="footer" />
    </AppDialogFooter>
  </AppDialogRoot>
</template>
