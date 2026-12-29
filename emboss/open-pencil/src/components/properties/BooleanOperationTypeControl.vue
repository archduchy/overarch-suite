<script setup lang="ts">
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from 'reka-ui'
import { computed } from 'vue'
import IconListCollapse from '~icons/lucide/list-collapse'

import { useBooleanOperationType } from '@open-pencil/vue/controls/appearance'
import { MIXED } from '@open-pencil/vue/controls/node-props'
import { useEditorCommands } from '@open-pencil/vue/editor/commands'
import { useMessages } from '@open-pencil/vue/i18n'
import { useRetainedPopup } from '@open-pencil/vue/lifecycle/retention'

import { BOOLEAN_ICONS } from '@/components/icons'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppDropdownMenuRoot from '@/components/ui/menu/AppDropdownMenuRoot.vue'
import { menuItem, useMenuUI } from '@/components/ui/menu/menu'

/** Changes what an existing boolean group does with its layers. */
const { active, operation, setOperation } = useBooleanOperationType()
const panels = useMessages('panels')
const { open: popupOpen, portalActive } = useRetainedPopup()

const { getCommand, runCommand } = useEditorCommands()
const flatten = getCommand('selection.flatten')
const operations = computed(() =>
  (
    [
      ['UNION', panels.value.booleanUnion],
      ['SUBTRACT', panels.value.booleanSubtract],
      ['INTERSECT', panels.value.booleanIntersect],
      ['EXCLUDE', panels.value.booleanExclude]
    ] as const
  ).map(([id, label]) => ({ id, label, icon: BOOLEAN_ICONS[id] }))
)
const current = computed(() => operations.value.find((item) => item.id === operation.value))

const menuCls = useMenuUI({ content: 'min-w-40' })
const itemCls = menuItem({ justify: 'between' })
</script>

<template>
  <AppDropdownMenuRoot v-if="active" v-model:open="popupOpen">
    <DropdownMenuTrigger as-child>
      <IconButton
        :label="panels.booleanOperationType"
        menu
        size="xs"
        data-test-id="boolean-operation-type"
      >
        <component :is="current?.icon ?? BOOLEAN_ICONS.UNION" class="size-3.5" />
      </IconButton>
    </DropdownMenuTrigger>
    <DropdownMenuPortal v-if="portalActive">
      <DropdownMenuContent align="end" side="bottom" :side-offset="4" :class="menuCls.content">
        <DropdownMenuItem
          v-for="item in operations"
          :key="item.id"
          :data-test-id="`boolean-operation-type-${item.id.toLowerCase()}`"
          :class="itemCls"
          @select="setOperation(item.id)"
        >
          <div class="flex min-w-0 items-center gap-2">
            <component :is="item.icon" class="size-3.5 shrink-0 text-muted" />
            <span>{{ item.label }}</span>
          </div>
          <icon-lucide-check v-if="operation !== MIXED && operation === item.id" class="size-3.5" />
        </DropdownMenuItem>
        <!-- Flatten turns the groups into plain layers, as in Figma's boolean menu. -->
        <DropdownMenuSeparator :class="menuCls.separator" />
        <DropdownMenuItem
          data-test-id="boolean-operation-flatten"
          :class="itemCls"
          :disabled="!flatten.enabled.value"
          @select="runCommand('selection.flatten')"
        >
          <div class="flex min-w-0 items-center gap-2">
            <IconListCollapse class="size-3.5 shrink-0 text-muted" />
            <span>{{ flatten.label }}</span>
          </div>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </AppDropdownMenuRoot>
</template>
