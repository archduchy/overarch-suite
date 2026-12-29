<script setup lang="ts">
import { CheckboxIndicator, CheckboxRoot } from 'reka-ui'
import { tv } from 'tailwind-variants'

import theme from '@/theme/toggle/tick-box'

/** Named by `ariaLabel`, or by visible text through `ariaLabelledby`. */
const {
  modelValue = false,
  ariaLabel,
  ariaLabelledby,
  ariaDescribedby,
  disabled = false
} = defineProps<
  {
    modelValue?: boolean | 'indeterminate'
    disabled?: boolean
    ariaDescribedby?: string
  } & (
    | { ariaLabel: string; ariaLabelledby?: never }
    | { ariaLabel?: never; ariaLabelledby: string }
  )
>()

const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()
const styles = tv(theme)()
</script>

<template>
  <CheckboxRoot
    :model-value="modelValue"
    :aria-label="ariaLabel"
    :aria-labelledby="ariaLabelledby"
    :aria-describedby="ariaDescribedby"
    :disabled="disabled"
    :class="styles.root()"
    @update:model-value="(value) => emit('update:modelValue', value === true)"
  >
    <CheckboxIndicator :class="styles.indicator()">
      <icon-lucide-minus v-if="modelValue === 'indeterminate'" class="size-3" />
      <icon-lucide-check v-else class="size-3" />
    </CheckboxIndicator>
  </CheckboxRoot>
</template>
