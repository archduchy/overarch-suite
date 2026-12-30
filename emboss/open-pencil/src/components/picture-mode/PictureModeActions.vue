<script setup lang="ts">
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from 'reka-ui'
import { computed, shallowRef, useTemplateRef } from 'vue'

import { formatShortcut } from '@open-pencil/vue/editor/commands'
import { useMessages } from '@open-pencil/vue/i18n'

import { keyOf, type PictureKeyId } from '@/app/editor/picture-mode/keys'
import type { SelectionChange } from '@/app/editor/picture-mode/selection'
import type { PictureMode } from '@/app/editor/picture-mode/state'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppDropdownMenuRoot from '@/components/ui/menu/AppDropdownMenuRoot.vue'
import AppShortcutText from '@/components/ui/menu/AppShortcutText.vue'
import { menu as menuStyles, useMenuUI } from '@/components/ui/menu/menu'
import MenuScrollArea from '@/components/ui/menu/MenuScrollArea.vue'

import PictureModeAmountDialog from './PictureModeAmountDialog.vue'

/** Everything that is done to the selection, or to all pixels without one. */
const { mode } = defineProps<{ mode: PictureMode }>()
const messages = useMessages('painting')
const menu = useMenuUI({ content: 'min-w-56' })
const item = menuStyles().item()

interface Entry {
  label: string
  key?: PictureKeyId
  change?: SelectionChange
  /** Whether it needs something selected. */
  selected?: boolean
}
const groups = computed<Entry[][]>(() => {
  const t = messages.value
  return [
    [
      { label: t.selectAll, key: 'select-all' },
      { label: t.deselect, key: 'deselect', selected: true },
      { label: t.invert, key: 'invert' },
      { label: t.featherSelection, change: 'feather', selected: true },
      { label: t.growSelection, change: 'grow', selected: true },
      { label: t.shrinkSelection, change: 'shrink', selected: true }
    ],
    [
      { label: t.transform, key: 'transform' },
      { label: t.copyToLayer, key: 'copy-to-layer' },
      { label: t.fillFront, key: 'fill-front' },
      { label: t.fillBack, key: 'fill-back' },
      { label: t.delete, key: 'delete' }
    ]
  ]
})
const hasSelection = computed(() => mode.selectionVersion >= 0 && !!mode.session?.selection)

const trigger = useTemplateRef('trigger')
const requested = shallowRef<SelectionChange | null>(null)
const changing = shallowRef<SelectionChange | null>(null)
function run({ key, change }: Entry) {
  if (change) requested.value = change
  else if (key) mode.press?.(key, new KeyboardEvent('keydown'))
}

/** The dialog opens from the menu's button, not from an item that is gone, so focus returns there. */
function askAfterMenu(event: Event) {
  if (!requested.value) return
  event.preventDefault()
  trigger.value?.focus()
  changing.value = requested.value
  requested.value = null
}
</script>

<template>
  <AppDropdownMenuRoot>
    <DropdownMenuTrigger as-child>
      <IconButton
        ref="trigger"
        :label="messages.selection"
        menu
        side="bottom"
        data-test-id="picture-mode-selection"
      >
        <icon-lucide-square-dashed class="size-3.5" />
      </IconButton>
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        side="bottom"
        align="end"
        :side-offset="8"
        :class="menu.content"
        @close-auto-focus="askAfterMenu"
      >
        <MenuScrollArea>
          <template v-for="(entries, index) in groups" :key="index">
            <DropdownMenuSeparator v-if="index > 0" :class="menu.separator" />
            <DropdownMenuItem
              v-for="entry in entries"
              :key="entry.label"
              :class="item"
              :disabled="entry.selected && !hasSelection"
              :data-test-id="`picture-action-${entry.key ?? entry.change}`"
              @select="run(entry)"
            >
              <span>{{ entry.label }}</span>
              <AppShortcutText v-if="entry.key">{{
                formatShortcut(keyOf(entry.key))
              }}</AppShortcutText>
            </DropdownMenuItem>
          </template>
        </MenuScrollArea>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </AppDropdownMenuRoot>
  <PictureModeAmountDialog v-model="changing" :mode="mode" />
</template>
