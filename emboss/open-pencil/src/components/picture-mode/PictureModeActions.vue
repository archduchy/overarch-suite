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

import { useEditorStore } from '@/app/editor/active-store'
import { removeColor } from '@/app/editor/picture-mode/cleanup'
import { startCutout } from '@/app/editor/picture-mode/cutout'
import { keyOf, type PictureKeyId } from '@/app/editor/picture-mode/keys'
import { startRefine } from '@/app/editor/picture-mode/refine'
import type { AskedAmount } from '@/app/editor/picture-mode/selection'
import type { PictureMode } from '@/app/editor/picture-mode/state'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppDropdownMenuRoot from '@/components/ui/menu/AppDropdownMenuRoot.vue'
import AppShortcutText from '@/components/ui/menu/AppShortcutText.vue'
import { menu as menuStyles, useMenuUI } from '@/components/ui/menu/menu'
import MenuScrollArea from '@/components/ui/menu/MenuScrollArea.vue'

import PictureModeAmountDialog from './PictureModeAmountDialog.vue'

/** Everything that is done to the selection, or to all pixels without one. */
const { mode } = defineProps<{ mode: PictureMode }>()
const store = useEditorStore()
const messages = useMessages('painting')
const menu = useMenuUI({ content: 'min-w-56' })
const item = menuStyles().item()

interface Entry {
  label: string
  key?: PictureKeyId
  change?: AskedAmount
  /** What it does by itself, where no key does the same. */
  id?: string
  run?: () => unknown
  /** Whether it needs something selected. */
  selected?: boolean
  /** Whether it changes the picture's own pixels, which are not open while the mask is. */
  picture?: boolean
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
      { label: t.shrinkSelection, change: 'shrink', selected: true },
      {
        label: t.improveEdge,
        id: 'improve-edge',
        run: () => startRefine(mode, 'selection'),
        selected: true
      }
    ],
    [
      { label: t.transform, key: 'transform' },
      { label: t.copyToLayer, key: 'copy-to-layer' },
      { label: t.fillFront, key: 'fill-front' },
      { label: t.fillBack, key: 'fill-back' },
      { label: t.delete, key: 'delete' }
    ],
    [
      { label: t.cutOutWithLines, id: 'lines', run: () => startCutout(store, mode) },
      { label: t.removeFringe, change: 'fringe', picture: true },
      {
        label: t.mainColorAway,
        id: 'main-color-away',
        run: () => removeColor(mode, 'main-color'),
        picture: true
      },
      {
        label: t.blackAway,
        id: 'black-away',
        run: () => removeColor(mode, 'black'),
        picture: true
      },
      { label: t.whiteAway, id: 'white-away', run: () => removeColor(mode, 'white'), picture: true }
    ]
  ]
})
const hasSelection = computed(() => mode.selectionVersion >= 0 && !!mode.session?.selection)

const trigger = useTemplateRef('trigger')
const requested = shallowRef<AskedAmount | null>(null)
const changing = shallowRef<AskedAmount | null>(null)
const onMask = computed(() => mode.session?.part === 'mask')
function run({ key, change, run: act }: Entry) {
  if (change) requested.value = change
  else if (act) void act()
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
const rests = ({ selected, picture }: Entry) =>
  (selected === true && !hasSelection.value) || (picture === true && onMask.value)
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
        :collision-padding="8"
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
              :disabled="rests(entry)"
              :data-test-id="`picture-action-${entry.key ?? entry.change ?? entry.id}`"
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
