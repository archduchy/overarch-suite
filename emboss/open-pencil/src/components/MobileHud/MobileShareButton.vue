<script setup lang="ts">
import { PopoverContent, PopoverPortal, PopoverTrigger } from 'reka-ui'

import { provideCollabPanel } from '@/components/collab-panel/context'
import SharePanel from '@/components/collab-panel/SharePanel.vue'
import { boardPanel } from '@/components/collab-panel/ui'
import HudButton from '@/components/mobile-hud/HudButton.vue'
import AppPopoverRoot from '@/components/ui/overlay/AppPopoverRoot.vue'
import { usePopoverUI } from '@/components/ui/overlay/popover'

/** Share on a phone, with the panel the desktop's Share button opens. */
const collab = provideCollabPanel()
const cls = usePopoverUI({ content: boardPanel().content() })
</script>

<template>
  <AppPopoverRoot v-model:open="collab.popoverOpen">
    <PopoverTrigger as-child>
      <HudButton :label="collab.messages.share" data-test-id="mobile-share">
        <template #leading><icon-lucide-share-2 class="size-3.5" /></template>
      </HudButton>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        :class="cls.content"
        :side-offset="8"
        :collision-padding="8"
        side="bottom"
        align="end"
        @open-auto-focus.prevent
      >
        <SharePanel />
      </PopoverContent>
    </PopoverPortal>
  </AppPopoverRoot>
</template>
