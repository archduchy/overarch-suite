<script setup lang="ts">
import { DialogClose } from 'reka-ui'

import { useMessages } from '@open-pencil/vue/i18n'

import { useDialogUI } from '@/components/ui/dialog/ui'

const { ariaLabel, class: className } = defineProps<{
  ariaLabel: string
  class?: string
}>()

const cls = useDialogUI({ close: className })
const common = useMessages('common')
</script>

<template>
  <DialogClose as-child>
    <button type="button" data-slot="dialog-close" :class="cls.close" :aria-label="ariaLabel">
      <slot>{{ common.close }}</slot>
    </button>
  </DialogClose>
</template>
