<script setup lang="ts">
import { AlertDialogContent, AlertDialogOverlay, AlertDialogPortal, AlertDialogRoot } from 'reka-ui'
import { computed } from 'vue'

import { useOverlayOpen } from '@open-pencil/vue/lifecycle/overlays'

import { provideChrome } from '@/components/ui/chrome/scope'
import { useDialogLayer } from '@/components/ui/dialog/layer'
import { useDialogUI, type DialogUI, type DialogVariants } from '@/components/ui/dialog/ui'

defineOptions({ inheritAttrs: false })

const {
  size = 'sm',
  height = 'auto',
  ui
} = defineProps<{
  size?: DialogVariants['size']
  height?: DialogVariants['height']
  ui?: DialogUI
}>()

const emit = defineEmits<{
  escapeKeyDown: [event: KeyboardEvent]
  overlayClick: [event: MouseEvent]
}>()

const open = defineModel<boolean>('open', { default: false })
useOverlayOpen(open)
const { raised, covered } = useDialogLayer(open)
const cls = computed(() =>
  useDialogUI(ui, { size, height, raised: raised.value, covered: covered.value })
)
const chrome = provideChrome()
</script>

<template>
  <AlertDialogRoot :open="open" @update:open="open = $event">
    <AlertDialogPortal>
      <AlertDialogOverlay
        data-slot="alert-dialog-overlay"
        :class="cls.overlay"
        @click="emit('overlayClick', $event)"
      />
      <AlertDialogContent
        v-bind="{ ...chrome, ...$attrs }"
        :data-raised="raised || undefined"
        data-slot="alert-dialog-content"
        :class="cls.content"
        @escape-key-down="emit('escapeKeyDown', $event)"
      >
        <slot />
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>
