<script setup lang="ts">
import { TabsList } from 'reka-ui'
import { computed, normalizeClass, useTemplateRef, type HTMLAttributes } from 'vue'

import { useScrollFade } from '@/components/ui/list/useScrollFade'

import { tabs } from './ui'

const {
  label,
  class: className,
  ui
} = defineProps<{ label: string; class?: HTMLAttributes['class']; ui?: { list?: string } }>()
const styles = tabs()
const list = useTemplateRef<{ $el: HTMLElement }>('list')
const fade = useScrollFade(computed(() => list.value?.$el))
</script>

<template>
  <TabsList
    ref="list"
    v-bind="fade"
    :aria-label="label"
    data-slot="list"
    :class="styles.list({ class: [ui?.list, normalizeClass(className)] })"
  >
    <slot />
  </TabsList>
</template>
