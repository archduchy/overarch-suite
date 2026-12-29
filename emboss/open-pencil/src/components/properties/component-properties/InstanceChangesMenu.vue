<script setup lang="ts">
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from 'reka-ui'

import { useEditorCommands } from '@open-pencil/vue/editor/commands'
import { INSTANCE_CHANGE_LABELS } from '@open-pencil/vue/editor/menu-model'
import { useSelectionState } from '@open-pencil/vue/editor/selection-state'
import { useMessages } from '@open-pencil/vue/i18n'
import { useRetainedPopup } from '@open-pencil/vue/lifecycle/retention'

import IconButton from '@/components/ui/button/IconButton.vue'
import AppDropdownMenuRoot from '@/components/ui/menu/AppDropdownMenuRoot.vue'
import { menuItem, useMenuUI } from '@/components/ui/menu/menu'
import MenuScrollArea from '@/components/ui/menu/MenuScrollArea.vue'

const { editor, isInstance, instanceChangeKinds } = useSelectionState()
const { getCommand } = useEditorCommands()
const push = getCommand('selection.pushInstanceChanges')
const resetAll = getCommand('selection.resetInstanceChanges')
const menu = useMessages('menu')
const { open: popupOpen, portalActive } = useRetainedPopup()

const menuCls = useMenuUI({ content: 'min-w-56' })
const itemCls = menuItem()
</script>

<template>
  <!-- A layer inside an instance has the menu while it holds changes of its own. -->
  <AppDropdownMenuRoot v-if="isInstance || instanceChangeKinds.length > 0" v-model:open="popupOpen">
    <DropdownMenuTrigger as-child>
      <IconButton :label="menu.instanceChanges" data-test-id="instance-changes-menu">
        <icon-lucide-ellipsis class="size-3.5" />
      </IconButton>
    </DropdownMenuTrigger>
    <DropdownMenuPortal v-if="portalActive">
      <DropdownMenuContent align="end" side="bottom" :side-offset="4" :class="menuCls.content">
        <MenuScrollArea>
          <DropdownMenuItem
            data-test-id="instance-changes-push"
            :class="itemCls"
            :disabled="!push.enabled.value"
            @select="push.run()"
          >
            {{ push.label }}
          </DropdownMenuItem>
          <DropdownMenuItem
            data-test-id="instance-changes-reset-all"
            :class="itemCls"
            :disabled="!resetAll.enabled.value"
            @select="resetAll.run()"
          >
            {{ resetAll.label }}
          </DropdownMenuItem>
          <template v-if="instanceChangeKinds.length > 0">
            <DropdownMenuSeparator :class="menuCls.separator" />
            <DropdownMenuItem
              v-for="kind in instanceChangeKinds"
              :key="kind"
              :data-test-id="`instance-changes-reset-${kind}`"
              :class="itemCls"
              @select="editor.resetInstanceChange(kind)"
            >
              {{ menu[INSTANCE_CHANGE_LABELS[kind]] }}
            </DropdownMenuItem>
          </template>
        </MenuScrollArea>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </AppDropdownMenuRoot>
</template>
