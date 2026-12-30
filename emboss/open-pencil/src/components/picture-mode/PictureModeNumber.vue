<script setup lang="ts">
import { computed } from 'vue'

import NumberField from '@/components/inputs/NumberField.vue'

/** A number of the options row. One that is a `share` is kept from 0 to 1 and shown in percent. */
const {
  label,
  share = false,
  min = 0,
  max
} = defineProps<{
  label: string
  share?: boolean
  min?: number
  max?: number
  suffix?: string
}>()
const value = defineModel<number>({ required: true })
const shown = computed(() => (share ? Math.round(value.value * 100) : value.value))

function set(next: number) {
  value.value = share ? next / 100 : next
}
</script>

<template>
  <NumberField
    :model-value="shown"
    :min="min"
    :max="max ?? (share ? 100 : undefined)"
    :label="label"
    :suffix="share ? '%' : suffix"
    @update:model-value="set"
  />
</template>
