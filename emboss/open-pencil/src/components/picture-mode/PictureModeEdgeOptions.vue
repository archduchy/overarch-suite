<script setup lang="ts">
import { tv } from 'tailwind-variants'

import { useMessages } from '@open-pencil/vue/i18n'

import { applyRefine, cancelRefine, changeRefine } from '@/app/editor/picture-mode/refine'
import type { OpenRefine, PictureMode } from '@/app/editor/picture-mode/state'
import IconButton from '@/components/ui/button/IconButton.vue'
import paintingTheme from '@/theme/painting'

import PictureModeNumber from './PictureModeNumber.vue'

/** How the edge of a selection or a mask is made better, seen on the picture at once. */
const { mode, refine } = defineProps<{ mode: PictureMode; refine: OpenRefine }>()
const messages = useMessages('painting')
const styles = tv(paintingTheme)()
</script>

<template>
  <div data-test-id="picture-edge-options">
    <div :class="styles.group()">
      <PictureModeNumber
        :model-value="refine.settings.smooth"
        :max="100"
        :label="messages.smoothEdge"
        :class="styles.number()"
        data-test-id="picture-edge-smooth"
        @update:model-value="changeRefine(mode, { smooth: $event })"
      />
      <PictureModeNumber
        :model-value="refine.settings.shift"
        :min="-50"
        :max="50"
        :label="messages.moveEdge"
        :class="styles.number()"
        data-test-id="picture-edge-shift"
        @update:model-value="changeRefine(mode, { shift: $event })"
      />
    </div>
    <div :class="styles.group()">
      <PictureModeNumber
        :model-value="refine.settings.feather"
        :max="250"
        :label="messages.feather"
        :class="styles.number()"
        data-test-id="picture-edge-feather"
        @update:model-value="changeRefine(mode, { feather: $event })"
      />
      <PictureModeNumber
        :model-value="refine.settings.contrast"
        share
        :label="messages.contrast"
        :class="styles.number()"
        data-test-id="picture-edge-contrast"
        @update:model-value="changeRefine(mode, { contrast: $event })"
      />
      <IconButton
        :label="messages.cancelEdge"
        side="bottom"
        data-test-id="picture-edge-cancel"
        @click="cancelRefine(mode)"
      >
        <icon-lucide-x class="size-3.5" />
      </IconButton>
      <IconButton
        :label="messages.applyEdge"
        side="bottom"
        data-test-id="picture-edge-apply"
        @click="applyRefine(mode)"
      >
        <icon-lucide-check class="size-3.5" />
      </IconButton>
    </div>
  </div>
</template>
