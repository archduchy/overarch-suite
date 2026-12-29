<script setup lang="ts">
import { computed, useId } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { selectedPictures } from '@/app/editor/picture/shown'
import AppButton from '@/components/ui/button/AppButton.vue'

/**
 * The way from the simple picker to the Picture section, which has the tools for the picture a layer
 * shows. The slot takes its place for a picture that section doesn't have, as an outline's.
 */
const { imageHash } = defineProps<{ imageHash?: string }>()
const emit = defineEmits<{ leave: [] }>()
defineSlots<{ default(): unknown }>()

const store = useEditorStore()
const messages = useMessages('picture')
const hintId = useId()
const pictures = useSceneComputed(() => selectedPictures(store))
const inSection = computed(() => pictures.value.some(({ hash }) => hash === imageHash))
</script>

<template>
  <div v-if="inSection" class="flex flex-col gap-1.5">
    <AppButton
      size="xs"
      variant="soft"
      class="w-full"
      :aria-describedby="hintId"
      data-test-id="simple-picture-tools"
      @click="emit('leave')"
    >
      <template #leading><icon-lucide-sliders-horizontal aria-hidden="true" /></template>
      {{ messages.tools }}
    </AppButton>
    <p :id="hintId" class="m-0 text-2xs leading-normal text-muted">
      {{ messages.toolsHint }}
    </p>
  </div>
  <slot v-else />
</template>
