<script setup lang="ts">
import { useTemplateRef } from 'vue'

import { useDialogUI, type DialogUI } from '@/components/ui/dialog/ui'
import { useScrollFade } from '@/components/ui/list/useScrollFade'

const { ui } = defineProps<{ ui?: DialogUI }>()
const cls = useDialogUI(ui)
const fade = useScrollFade(useTemplateRef<HTMLElement>('body'))
</script>

<template>
  <div ref="body" v-bind="fade" data-slot="dialog-body" :class="cls.body">
    <slot />
  </div>
</template>
