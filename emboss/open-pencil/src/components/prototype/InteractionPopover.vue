<script setup lang="ts">
import { PopoverClose, PopoverContent, PopoverPortal, PopoverTrigger } from 'reka-ui'

import type { SceneNode } from '@open-pencil/scene-graph'
import type { PrototypeInteraction } from '@open-pencil/scene-graph/prototype'
import { useMessages } from '@open-pencil/vue/i18n'

import AppButton from '@/components/ui/button/AppButton.vue'
import { useInlineSide } from '@/components/ui/direction/inline-side'
import AppPopoverRoot from '@/components/ui/overlay/AppPopoverRoot.vue'
import { usePopoverUI } from '@/components/ui/overlay/popover'

import InteractionDetails from './InteractionDetails.vue'

/** An interaction's details beside the panel, opened by its row or by its arrow on the canvas. */
const { nodeIds, source, interaction, index } = defineProps<{
  nodeIds: string[]
  source: SceneNode
  interaction: PrototypeInteraction
  index: number
}>()
const open = defineModel<boolean>('open', { required: true })

const messages = useMessages('prototype')
const common = useMessages('common')
const startSide = useInlineSide('start')
const styles = usePopoverUI({
  content: 'flex max-h-[80vh] w-64 max-w-[calc(100vw-1rem)] flex-col',
  header: 'flex items-center justify-between border-b border-border px-3 py-2',
  body: 'flex min-h-0 flex-col gap-3 overflow-y-auto p-3'
})
</script>

<template>
  <AppPopoverRoot v-model:open="open" overlay-kind="picker">
    <PopoverTrigger as-child><slot /></PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        data-history="document"
        :side="startSide"
        align="start"
        :side-offset="16"
        :collision-padding="8"
        :aria-label="messages.interactionDetails"
        :class="styles.content"
        data-test-id="interaction-details"
      >
        <div :class="styles.header">
          <h3 class="text-xs font-semibold text-surface">{{ messages.interactionDetails }}</h3>
          <PopoverClose as-child>
            <AppButton :aria-label="common.close"><icon-lucide-x class="size-3.5" /></AppButton>
          </PopoverClose>
        </div>
        <div :class="styles.body">
          <InteractionDetails
            :node-ids="nodeIds"
            :source="source"
            :interaction="interaction"
            :index="index"
          />
        </div>
      </PopoverContent>
    </PopoverPortal>
  </AppPopoverRoot>
</template>
