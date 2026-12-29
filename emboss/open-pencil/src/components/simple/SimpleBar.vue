<script setup lang="ts">
import { tv } from 'tailwind-variants'

import { useMessages } from '@open-pencil/vue/i18n'

import { setEditorMode } from '@/app/editor/simple'
import AppButton from '@/components/ui/button/AppButton.vue'
import simplePanelTheme from '@/theme/simple/panel'

/** Says that the simple editor shows, and leads back to the full one. */
const { titleId } = defineProps<{
  /** The id of the title, which names the panel below. */
  titleId: string
}>()
defineSlots<{
  /** The zoom, where the bar has room for it. */
  default?(): unknown
}>()

const messages = useMessages('simple')
const styles = tv(simplePanelTheme)()
</script>

<template>
  <div data-test-id="simple-bar" :class="styles.bar()">
    <span :id="titleId" :class="styles.title()">{{ messages.simpleMode }}</span>
    <AppButton
      variant="outline"
      size="xs"
      data-test-id="simple-show-everything"
      :class="styles.everything()"
      @click="setEditorMode('full')"
    >
      {{ messages.showEverything }}
    </AppButton>
    <div v-if="$slots.default" :class="styles.zoom()">
      <slot />
    </div>
  </div>
</template>
