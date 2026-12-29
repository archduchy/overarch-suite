<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import type { RemovalRun } from '@/app/editor/picture/state'
import AppButton from '@/components/ui/button/AppButton.vue'
import pictureTheme from '@/theme/picture'

/** Says that a background is being removed, and stops it. */
const { run } = defineProps<{ run: RemovalRun }>()
const messages = useMessages('picture')
const common = useMessages('common')
const styles = tv(pictureTheme)()
const label = computed(() =>
  run.count === 1
    ? messages.value.removing
    : messages.value.removingOf({ current: run.current, count: run.count })
)
</script>

<template>
  <div :class="styles.row()" data-test-id="picture-busy">
    <span role="status" :class="styles.busy()">
      <icon-lucide-loader-circle :class="styles.spinner()" aria-hidden="true" />
      <span>{{ label }}</span>
    </span>
    <AppButton size="xs" variant="soft" data-test-id="picture-cancel" @click="run.cancel()">
      {{ common.cancel }}
    </AppButton>
  </div>
</template>
