<script setup lang="ts">
import { useFullscreen, useMediaQuery } from '@vueuse/core'
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { askWindow, isOwnWindow } from '@/app/shell/own-window/link'
import { useOwnWindowState } from '@/app/shell/own-window/use'
import { isTauri } from '@/app/tauri/env'
import IconButton from '@/components/ui/button/IconButton.vue'

/** Gives the page the whole screen and back, at the end of the top bar, as F11 does. */
const look = useMessages('look')
const { isSupported, isFullscreen, toggle } = useFullscreen()
/** Emboss's own window fills the screen itself; the page asks it to. */
const ownWindow = isOwnWindow()
const ownState = useOwnWindowState()
const full = computed(() => (ownWindow ? ownState.value.full : isFullscreen.value))
const fillsScreen = useMediaQuery('(display-mode: fullscreen)')
/** What F11 opened only F11 closes, so the button has nothing to do then. */
const shown = computed(
  () => ownWindow || (isSupported.value && !isTauri() && (isFullscreen.value || !fillsScreen.value))
)
function press() {
  if (ownWindow) askWindow({ ask: 'full' })
  else void toggle()
}
</script>

<template>
  <IconButton
    v-if="shown"
    size="md"
    side="bottom"
    class="chrome:size-6.5"
    :label="full ? look.exitFullScreen : look.fullScreen"
    data-test-id="tabbar-full-screen"
    @click="press"
  >
    <icon-lucide-minimize v-if="full" class="size-3.5" />
    <icon-lucide-maximize v-else class="size-3.5" />
  </IconButton>
</template>
