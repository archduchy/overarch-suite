<script setup lang="ts">
import { useMessages } from '@open-pencil/vue/i18n'

import { provideChrome } from '@/components/ui/chrome/scope'
import { motionStyles } from '@/theme/motion/styles'

// The whole window while the app opens what it started with, drawn as the boot splash is
// (`src/splash`): the page's own colour, and one sentence once it takes long.
const libraryMessages = useMessages('panels/libraries')
const look = useMessages('look')
const chrome = provideChrome()
</script>

<template>
  <div
    v-bind="chrome"
    data-test-id="loading-screen"
    role="status"
    aria-busy="true"
    :aria-label="libraryMessages.loading"
    class="fixed inset-0 z-50 flex items-center justify-center bg-canvas px-6"
  >
    <p :class="['text-center text-muted', motionStyles.late]">{{ look.stillLoading }}</p>
  </div>
</template>
