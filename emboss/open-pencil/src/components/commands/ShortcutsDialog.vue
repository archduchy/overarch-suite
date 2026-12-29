<script setup lang="ts">
import { matchesKeyboardEvent } from '@tanstack/hotkeys'
import { useEventListener } from '@vueuse/core'
import { DialogDescription, DialogTitle, VisuallyHidden } from 'reka-ui'
import { computed, ref, watch } from 'vue'
import X from '~icons/lucide/x'

import { isInputElement } from '@open-pencil/vue/editor/keyboard'
import { useMessages } from '@open-pencil/vue/i18n'

import { openShortcutsDialog, shortcutsDialogOpen } from '@/app/shell/shortcuts/dialog'
import { useShortcutGroups } from '@/app/shell/shortcuts/groups'
import { SHORTCUTS_DIALOG_SHORTCUT } from '@/app/shell/shortcuts/keys'
import { useToolLabels } from '@/components/toolbar/labels'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppDialogRoot from '@/components/ui/dialog/AppDialogRoot.vue'
import AppInput from '@/components/ui/input/AppInput.vue'

import { useCommandPaletteUI } from './ui'

const menu = useMessages('menu')
const common = useMessages('common')
const ui = useCommandPaletteUI()
const groups = useShortcutGroups(useToolLabels())
const query = ref('')
const shown = computed(() => {
  const wanted = query.value.trim().toLowerCase()
  if (!wanted) return groups.value
  return groups.value
    .map((group) => ({
      ...group,
      rows: group.rows.filter((row) =>
        `${row.label} ${row.keys.map((keys) => keys.join('+')).join(' ')}`
          .toLowerCase()
          .includes(wanted)
      )
    }))
    .filter((group) => group.rows.length > 0)
})

watch(shortcutsDialogOpen, (open) => {
  if (open) query.value = ''
})

useEventListener(window, 'keydown', (event) => {
  if (!matchesKeyboardEvent(event, SHORTCUTS_DIALOG_SHORTCUT)) return
  if (isInputElement(document.activeElement)) return
  event.preventDefault()
  openShortcutsDialog()
})
</script>

<template>
  <AppDialogRoot
    v-model:open="shortcutsDialogOpen"
    size="md"
    :ui="{ content: 'w-[min(40rem,94vw)] p-0', overlay: 'bg-(--chrome-veil-light)' }"
  >
    <VisuallyHidden>
      <DialogTitle>{{ menu.keyboardShortcuts }}</DialogTitle>
      <DialogDescription>{{ menu.shortcutsSearch }}</DialogDescription>
    </VisuallyHidden>
    <div :class="ui.root" data-test-id="shortcuts-dialog">
      <div :class="ui.searchWrapper">
        <AppInput
          v-model="query"
          :class="ui.search"
          :placeholder="menu.shortcutsSearch"
          :aria-label="menu.shortcutsSearch"
          autofocus
        />
        <IconButton
          class="ms-2"
          size="md"
          :label="common.close"
          @click="shortcutsDialogOpen = false"
        >
          <X class="size-5" />
        </IconButton>
      </div>
      <div :class="ui.content">
        <section v-for="group in shown" :key="group.id" :class="ui.group">
          <h3 :class="ui.label">{{ group.label }}</h3>
          <div v-for="row in group.rows" :key="row.id" class="flex min-h-7 items-center gap-2 px-2">
            <span :class="ui.itemLabel" class="text-[0.8125rem] text-surface">{{ row.label }}</span>
            <span v-for="(keys, index) in row.keys" :key="index" :class="ui.shortcut">
              <kbd v-for="key in keys" :key="key" :class="ui.key">{{ key }}</kbd>
            </span>
          </div>
        </section>
        <p v-if="shown.length === 0" class="px-4 py-8 text-center text-xs text-muted">
          {{ menu.shortcutsEmpty }}
        </p>
      </div>
    </div>
  </AppDialogRoot>
</template>
