<script setup lang="ts">
import { computed, ref } from 'vue'

import { useInstanceSwap } from '@open-pencil/vue/controls/component-props'
import { useMessages } from '@open-pencil/vue/i18n'

import IconButton from '@/components/ui/button/IconButton.vue'
import AppPicker from '@/components/ui/select/AppPicker.vue'

/**
 * Figma's swap instance list. With a `name` it opens from that name, as the header of a selected
 * instance does; without one, from a button.
 */
const { instanceIds, name } = defineProps<{ instanceIds: string[]; name?: string }>()
const panels = useMessages('panels')
const common = useMessages('common')
const open = ref(false)
const { current, options, swap } = useInstanceSwap(() => instanceIds, open)
const items = computed(() =>
  options.value.map((option) => ({ value: option.value, label: option.label }))
)
</script>

<template>
  <AppPicker
    v-model:open="open"
    :heading="panels.swapInstance"
    :items="items"
    :selected="current"
    density="compact"
    :search-placeholder="panels.searchInstances"
    :empty-label="panels.noComponentsFound"
    :close-label="common.close"
    @select="swap"
  >
    <template #trigger>
      <button
        v-if="name !== undefined"
        type="button"
        aria-haspopup="listbox"
        data-test-id="instance-swap-trigger"
        class="flex max-w-full min-w-0 cursor-pointer items-center gap-1"
        :aria-label="`${name}, ${panels.swapInstance}`"
      >
        <span class="truncate">{{ name }}</span>
        <icon-lucide-chevron-down class="size-3 shrink-0 text-muted" aria-hidden="true" />
      </button>
      <IconButton v-else :label="panels.swapInstance" data-test-id="instance-swap-selection">
        <icon-lucide-repeat-2 class="size-3.5" />
      </IconButton>
    </template>
  </AppPicker>
</template>
