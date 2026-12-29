<script setup lang="ts">
import { ContextMenuItem } from 'reka-ui'
import { onBeforeUnmount, shallowRef } from 'vue'

import type { MenuActionNode } from '@open-pencil/vue/editor/menu-model'
import { useMessages } from '@open-pencil/vue/i18n'
import { vTestId } from '@open-pencil/vue/testing'

import AppShortcutText from '@/components/ui/menu/AppShortcutText.vue'

const { entry } = defineProps<{ entry: MenuActionNode }>()
const emit = defineEmits<{ select: [] }>()

const t = useMessages('menu')

/** Reka focuses the entry the pointer or the arrow keys are on; a menu that closes blurs none. */
const highlighted = shallowRef(false)
function setHighlighted(on: boolean) {
  if (highlighted.value === on) return
  highlighted.value = on
  entry.onHighlight?.(on)
}
onBeforeUnmount(() => setHighlighted(false))
</script>

<template>
  <ContextMenuItem
    v-test-id="entry.testId"
    :disabled="entry.disabled"
    @focus="setHighlighted(true)"
    @blur="setHighlighted(false)"
    @select="emit('select')"
  >
    <component :is="entry.icon" v-if="entry.icon" class="size-3.5 shrink-0 text-muted" />
    <span class="min-w-0 flex-1 truncate">{{ entry.label }}</span>
    <AppShortcutText v-if="entry.shortcut">{{ entry.shortcut }}</AppShortcutText>
    <icon-lucide-lock
      v-if="entry.locked"
      role="img"
      :aria-label="t.lockedLayer"
      class="size-3 shrink-0 text-muted"
    />
  </ContextMenuItem>
</template>
