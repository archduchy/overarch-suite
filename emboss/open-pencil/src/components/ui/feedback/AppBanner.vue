<script setup lang="ts">
import { useLocalStorage } from '@vueuse/core'
import { computed } from 'vue'

import { provideChrome } from '@/components/ui/chrome/scope'

import { banner, type BannerProps } from './banner'

const { storageKey, ui } = defineProps<BannerProps>()
const emit = defineEmits<{ action: [] }>()
const slots = defineSlots<{ default(): unknown; action?(): unknown; dismiss?(): unknown }>()

const chrome = provideChrome()
const dismissed = storageKey ? useLocalStorage(storageKey, false) : null
const styles = computed(() => {
  const theme = banner()
  return {
    root: theme.root({ class: ui?.root }),
    icon: theme.icon({ class: ui?.icon }),
    content: theme.content({ class: ui?.content }),
    action: theme.action({ class: ui?.action }),
    dismiss: theme.dismiss({ class: ui?.dismiss })
  }
})
</script>

<template>
  <div v-if="!dismissed" v-bind="chrome" :class="styles.root" data-slot="banner" role="status">
    <icon-lucide-info :class="styles.icon" aria-hidden="true" />
    <span :class="styles.content"><slot /></span>
    <button
      v-if="slots.action"
      type="button"
      data-slot="banner-action"
      :class="styles.action"
      @click="emit('action')"
    >
      <slot name="action" />
    </button>
    <button
      v-if="storageKey"
      type="button"
      data-slot="banner-dismiss"
      :class="styles.dismiss"
      @click="dismissed = true"
    >
      <slot name="dismiss" />
    </button>
  </div>
</template>
