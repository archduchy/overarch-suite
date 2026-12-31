<script setup lang="ts">
import { useTimeout } from '@vueuse/core'
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import type { BusyWork } from '@/app/editor/picture-mode/state'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppProgress from '@/components/ui/feedback/AppProgress.vue'
import paintingTheme from '@/theme/painting'

/** Work that is done sooner than this shows nothing, so quick changes don't flicker. */
const PATIENCE_MS = 300

/** How far slow work is, with the button that stops it. */
const { busy } = defineProps<{ busy: BusyWork }>()
const messages = useMessages('painting')
const common = useMessages('common')
const styles = tv(paintingTheme)()
const isSlow = useTimeout(PATIENCE_MS)
const percent = computed(() => Math.round(busy.done * 100))
</script>

<template>
  <div v-if="isSlow" data-test-id="picture-busy-row">
    <span role="status" :class="styles.toolName()">{{ messages.busy }}</span>
    <AppProgress
      :amount="{ value: percent, max: 100 }"
      :aria-label="messages.busy"
      :class="styles.progress()"
    />
    <AppButton size="xs" variant="soft" data-test-id="picture-busy-stop" @click="busy.stop()">
      {{ common.cancel }}
    </AppButton>
  </div>
</template>
