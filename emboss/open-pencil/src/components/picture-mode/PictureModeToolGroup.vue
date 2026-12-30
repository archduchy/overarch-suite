<script setup lang="ts">
import {
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuTrigger,
  ToolbarButton
} from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { formatShortcut } from '@open-pencil/vue/editor/commands'
import { useMessages } from '@open-pencil/vue/i18n'

import { pickTool } from '@/app/editor/picture-mode/actions'
import { shownTool, type PictureMode } from '@/app/editor/picture-mode/state'
import { TOOL_GROUPS } from '@/app/editor/picture-mode/tools'
import { toolTip } from '@/app/editor/toolbar/shortcuts'
import ToolButton from '@/components/toolbar/ToolButton.vue'
import AppDropdownMenuRadioItem from '@/components/ui/menu/AppDropdownMenuRadioItem.vue'
import AppDropdownMenuRoot from '@/components/ui/menu/AppDropdownMenuRoot.vue'
import { useMenuUI } from '@/components/ui/menu/menu'
import MenuScrollArea from '@/components/ui/menu/MenuScrollArea.vue'
import Tip from '@/components/ui/overlay/Tip.vue'
import toolbarTheme from '@/theme/toolbar'

import { PICTURE_TOOL_ICONS } from './icons'

/** One button of the toolbar, with a menu beside it when several tools share it. */
const { mode, group, mobile } = defineProps<{
  mode: PictureMode
  /** The group's place in `TOOL_GROUPS`. */
  group: number
  mobile: boolean
}>()
const messages = useMessages('painting')
const menu = useMenuUI({ content: 'min-w-44' })
const tools = computed(() => TOOL_GROUPS[group].tools)
const shown = computed(() => shownTool(mode, group))
const active = computed(() => tools.value.includes(mode.tool))
const styles = computed(() => tv(toolbarTheme)({ active: active.value, mobile, side: 'bottom' }))
const key = computed(() => formatShortcut(TOOL_GROUPS[group].key) ?? '')
</script>

<template>
  <div :class="styles.flyoutGroup()">
    <Tip :label="toolTip(messages[shown], key)">
      <ToolButton
        :icon="PICTURE_TOOL_ICONS[shown]"
        :label="messages[shown]"
        :active="active"
        :mobile="mobile"
        :data-test-id="`picture-tool-${shown}`"
        @click="pickTool(mode, shown)"
      />
    </Tip>
    <AppDropdownMenuRoot v-if="tools.length > 1">
      <DropdownMenuTrigger as-child>
        <ToolbarButton
          :aria-label="messages.moreTools({ tool: messages[shown] })"
          :class="styles.flyoutTrigger()"
          :data-test-id="`picture-tools-${tools[0]}`"
        >
          <icon-lucide-chevron-down :class="styles.flyoutTriggerIcon()" />
        </ToolbarButton>
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent side="top" align="start" :side-offset="8" :class="menu.content">
          <MenuScrollArea>
            <DropdownMenuRadioGroup :model-value="shown">
              <AppDropdownMenuRadioItem
                v-for="tool in tools"
                :key="tool"
                :value="tool"
                :data-test-id="`picture-tool-item-${tool}`"
                @select="pickTool(mode, tool)"
              >
                <component :is="PICTURE_TOOL_ICONS[tool]" :class="menu.icon" />
                <span>{{ messages[tool] }}</span>
              </AppDropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </MenuScrollArea>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </AppDropdownMenuRoot>
  </div>
</template>
