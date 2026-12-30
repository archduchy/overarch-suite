<script setup lang="ts">
import { tv } from 'tailwind-variants'

import AppSwitch from '@/components/ui/toggle/AppSwitch.vue'
import paintingTheme from '@/theme/painting'

/** An option that is on or off, with its name beside it. */
const { label } = defineProps<{ label: string }>()
const value = defineModel<boolean>({ required: true })
const styles = tv(paintingTheme)()
</script>

<template>
  <label :class="styles.row()">
    <span aria-hidden="true">{{ label }}</span>
    <AppSwitch v-model="value" :label="label" />
  </label>
</template>
