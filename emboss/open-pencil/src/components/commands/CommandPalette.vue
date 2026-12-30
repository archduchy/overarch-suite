<script setup lang="ts">
import { matchesKeyboardEvent } from '@tanstack/hotkeys'
import { useEventListener } from '@vueuse/core'
import { DialogDescription, DialogTitle, VisuallyHidden } from 'reka-ui'
import { computed, watch } from 'vue'
import Search from '~icons/lucide/search'
import X from '~icons/lucide/x'

import { isInputElement } from '@open-pencil/vue/editor/keyboard'
import { useMessages } from '@open-pencil/vue/i18n'
import { CommandPaletteRoot } from '@open-pencil/vue/primitives/CommandPalette'

import { usePagePaletteGroup } from '@/app/editor/pages/palette'
import { isPainting } from '@/app/editor/picture-mode/painting'
import { useAsk } from '@/app/shell/commands/ask/use-ask'
import { useAppMenu } from '@/app/shell/menu/app-menu'
import { COMMAND_PALETTE_SHORTCUTS } from '@/app/shell/shortcuts/keys'
import { useStartsPaletteGroup } from '@/app/starts/palette'
import { toolIcons } from '@/components/icons'
import { useToolLabels } from '@/components/toolbar/labels'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppDialogRoot from '@/components/ui/dialog/AppDialogRoot.vue'
import { IS_BROWSER } from '@/constants'

import { useLeftField } from './left-field'
import { useCommandPaletteUI } from './ui'

const opensPalette = (event: KeyboardEvent) =>
  COMMAND_PALETTE_SHORTCUTS.some((chord) => matchesKeyboardEvent(event, chord))

const { commandGroups } = useAppMenu()
const pageGroup = usePagePaletteGroup()
const startsGroup = useStartsPaletteGroup()
// With a document in front, its own pages and commands come first; on Home, what to start.
const groups = computed(() =>
  pageGroup.value
    ? [pageGroup.value, ...commandGroups.value, startsGroup.value]
    : [startsGroup.value, ...commandGroups.value]
)
const { rank, placeholder, examples } = useAsk({ groups, toolLabels: useToolLabels(), toolIcons })
const commands = useMessages('commands')
const common = useMessages('common')
const paletteUI = useCommandPaletteUI()
const labels = computed(() => ({
  searchPlaceholder: commands.value.paletteSearchPlaceholder,
  searchLabel: commands.value.paletteSearchAriaLabel,
  paletteLabel: commands.value.paletteAriaLabel,
  empty: commands.value.paletteNoCommands,
  back: commands.value.paletteBack
}))
const open = defineModel<boolean>('open', { default: false })

const leftField = useLeftField()

function close() {
  open.value = false
}

/** What was chosen decides where the focus goes. */
function closeChosen() {
  leftField.forget()
  close()
}

watch(open, (isOpen) => {
  if (!isOpen) void leftField.goBack()
})

if (IS_BROWSER) {
  const openOnShortcut = (event: KeyboardEvent) => {
    event.preventDefault()
    if (open.value) return
    leftField.remember()
    open.value = true
  }
  // Outside a text field, before the editor's keyboard, which stops the browser's own action for
  // Mod+K and so marks every press there handled.
  useEventListener(
    window,
    'keydown',
    (event) => {
      if (!opensPalette(event) || isPainting()) return
      // A number field keeps its keys to itself, and has no link to add.
      const typing = isInputElement(document.activeElement)
      if (!typing || document.activeElement?.closest('[role=spinbutton]')) openOnShortcut(event)
    },
    { capture: true }
  )
  // In a text field the field goes first: text being edited on the canvas and a comment being
  // written take Mod+K to add a link, as in Figma; the editor's keyboard leaves it alone there.
  useEventListener(window, 'keydown', (event) => {
    if (!opensPalette(event) || event.defaultPrevented) return
    if (isInputElement(document.activeElement)) openOnShortcut(event)
  })
}
</script>

<template>
  <AppDialogRoot
    v-model:open="open"
    size="md"
    data-command-palette
    :ui="{
      content: 'w-[min(40rem,94vw)] p-0 [&_::-webkit-search-cancel-button]:appearance-none',
      overlay: 'bg-(--chrome-veil-light)'
    }"
    @escape-key-down="close"
  >
    <VisuallyHidden>
      <DialogTitle>{{ commands.paletteAriaLabel }}</DialogTitle>
      <DialogDescription>{{ commands.paletteDescription }}</DialogDescription>
    </VisuallyHidden>
    <CommandPaletteRoot
      :groups="groups"
      :labels="labels"
      :placeholder="placeholder"
      :examples="examples"
      :rank="rank"
      :ui="paletteUI"
      @select="closeChosen"
    >
      <template #search-leading>
        <Search class="mx-2 size-5 shrink-0 text-muted" />
      </template>
      <template #search-trailing="{ searchTerm, clear }">
        <IconButton v-if="searchTerm" class="ms-2" size="md" :label="common.clear" @click="clear">
          <X class="size-5" />
        </IconButton>
      </template>
      <template #empty>
        <p class="px-4 py-8 text-center text-xs text-muted">
          {{ commands.paletteNoCommands }}
        </p>
      </template>
      <template #item-icon="{ item }">
        <component :is="item.icon" v-if="item.icon" class="size-4" />
      </template>
    </CommandPaletteRoot>
  </AppDialogRoot>
</template>
