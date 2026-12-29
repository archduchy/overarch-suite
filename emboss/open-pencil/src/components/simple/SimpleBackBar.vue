<script setup lang="ts">
import { tv } from 'tailwind-variants'

import { useMessages } from '@open-pencil/vue/i18n'

import { switchKeepingFocus } from '@/app/editor/simple/focus'
import IconButton from '@/components/ui/button/IconButton.vue'
import simplePanelTheme from '@/theme/simple/panel'

/** Heads a panel the simple editor has no tab for, once a shortcut or the search opened it. */
const { label, titleId } = defineProps<{ label: string; titleId: string }>()
const emit = defineEmits<{ back: [] }>()

const messages = useMessages('simple')
const styles = tv(simplePanelTheme)()

/** The bar goes with the panel it heads, so a keyboard's focus moves on to the one it opens. */
function back() {
  void switchKeepingFocus('simple', () => emit('back'))
}
</script>

<template>
  <div data-test-id="simple-back-bar" :class="styles.back()">
    <IconButton :label="messages.backToDesign" size="xs" data-test-id="simple-back" @click="back">
      <icon-lucide-chevron-left data-direction="reading" class="size-3.5" />
    </IconButton>
    <span :id="titleId" :class="styles.title()">{{ label }}</span>
  </div>
</template>
