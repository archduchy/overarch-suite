<script setup lang="ts">
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuPortal,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from 'reka-ui'

import { useMessages } from '@open-pencil/vue/i18n'

import AppContextMenuRoot from '@/components/ui/menu/AppContextMenuRoot.vue'
import AppContextMenuTrigger from '@/components/ui/menu/AppContextMenuTrigger.vue'
import { useMenuUI } from '@/components/ui/menu/menu'
import MenuScrollArea from '@/components/ui/menu/MenuScrollArea.vue'

/** Right-click actions for the style or the folder under the pointer, which the list names. */
const { target, folders, disabled } = defineProps<{
  target?: 'style' | 'folder'
  /** Folders the style can move into, as their paths: "" is none. */
  folders: string[]
  disabled?: boolean
}>()
const emit = defineEmits<{
  edit: []
  rename: []
  duplicate: []
  moveToFolder: [folder: string]
  remove: []
  /** The menu has closed and returned focus, so what an action opens keeps it. */
  closed: [event: Event]
}>()

const messages = useMessages('panels/styles')
const variables = useMessages('variables/panel')
const pages = useMessages('pages')
const menu = useMenuUI({ content: 'w-52', item: 'justify-start gap-2' })
const dangerItem = useMenuUI({ item: 'justify-start gap-2 text-error' }).item
</script>

<template>
  <AppContextMenuRoot>
    <AppContextMenuTrigger as-child :disabled="disabled">
      <slot />
    </AppContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent
        :class="menu.content"
        data-test-id="styles-row-menu"
        @close-auto-focus="emit('closed', $event)"
      >
        <MenuScrollArea>
          <ContextMenuItem v-if="target === 'style'" :class="menu.item" @select="emit('edit')">
            <icon-lucide-sliders-horizontal :class="menu.icon" />
            {{ messages.editStyle }}
          </ContextMenuItem>
          <ContextMenuItem :class="menu.item" @select="emit('rename')">
            <icon-lucide-pencil :class="menu.icon" />
            {{ pages.rename }}
          </ContextMenuItem>
          <template v-if="target === 'style'">
            <ContextMenuItem :class="menu.item" @select="emit('duplicate')">
              <icon-lucide-copy :class="menu.icon" />
              {{ variables.duplicate }}
            </ContextMenuItem>
            <ContextMenuSub v-if="folders.length > 0">
              <ContextMenuSubTrigger :class="menu.subTrigger" data-test-id="styles-move-to-folder">
                <icon-lucide-folder-input :class="menu.icon" />
                <span class="flex-1">{{ messages.moveToFolder }}</span>
                <icon-lucide-chevron-right data-direction="reading" :class="menu.icon" />
              </ContextMenuSubTrigger>
              <ContextMenuPortal>
                <ContextMenuSubContent :class="menu.content">
                  <MenuScrollArea>
                    <ContextMenuItem
                      v-for="folder in folders"
                      :key="folder"
                      :class="menu.item"
                      @select="emit('moveToFolder', folder)"
                    >
                      {{ folder || messages.noFolder }}
                    </ContextMenuItem>
                  </MenuScrollArea>
                </ContextMenuSubContent>
              </ContextMenuPortal>
            </ContextMenuSub>
          </template>
          <ContextMenuSeparator :class="menu.separator" />
          <ContextMenuItem
            :class="dangerItem"
            data-test-id="styles-delete"
            @select="emit('remove')"
          >
            <icon-lucide-trash-2 :class="menu.icon" />
            {{ target === 'folder' ? messages.deleteFolder : pages.delete }}
          </ContextMenuItem>
        </MenuScrollArea>
      </ContextMenuContent>
    </ContextMenuPortal>
  </AppContextMenuRoot>
</template>
