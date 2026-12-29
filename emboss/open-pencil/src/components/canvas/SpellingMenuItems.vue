<script setup lang="ts">
import { ContextMenuItem, ContextMenuSeparator } from 'reka-ui'

import { useMessages } from '@open-pencil/vue/i18n'

import type { MisspelledWord } from '@/app/editor/spelling/use'
import { useMenuUI } from '@/components/ui/menu/menu'

/** What a right-click on a misspelled word offers, above the canvas menu's own items. */
const { misspelled } = defineProps<{ misspelled: MisspelledWord }>()
const menu = useMessages('menu')
const cls = useMenuUI({ separator: 'my-1' })
</script>

<template>
  <ContextMenuItem v-if="!misspelled.suggestions?.length" :class="cls.item" disabled>
    {{ misspelled.suggestions ? menu.noSuggestions : menu.findingSuggestions }}
  </ContextMenuItem>
  <ContextMenuItem
    v-for="suggestion in misspelled.suggestions ?? []"
    :key="suggestion"
    data-test-id="spelling-suggestion"
    :class="cls.item"
    @select="misspelled.replace(suggestion)"
  >
    <span class="min-w-0 flex-1 truncate">{{ suggestion }}</span>
  </ContextMenuItem>
  <ContextMenuSeparator :class="cls.separator" />
  <ContextMenuItem
    data-test-id="spelling-add"
    :class="cls.item"
    @select="misspelled.addToDictionary()"
  >
    {{ menu.addToDictionary }}
  </ContextMenuItem>
  <ContextMenuItem data-test-id="spelling-ignore" :class="cls.item" @select="misspelled.ignore()">
    {{ menu.ignoreSpelling }}
  </ContextMenuItem>
  <ContextMenuSeparator :class="cls.separator" />
</template>
