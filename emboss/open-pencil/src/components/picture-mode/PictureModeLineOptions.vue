<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { cutOut } from '@/app/editor/picture-mode/cutout'
import { LINE_COLORS } from '@/app/editor/picture-mode/gesture/lines'
import { hasDrawn, startOver, takeBack } from '@/app/editor/picture-mode/lines'
import {
  dropDrawn,
  type LineSide,
  type OpenLines,
  type PictureMode
} from '@/app/editor/picture-mode/state'
import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import SegmentedControl from '@/components/ui/select/SegmentedControl.vue'
import paintingTheme from '@/theme/painting'

import PictureModeSwitch from './PictureModeSwitch.vue'

/** The two lines a thing is cut out with: which one is drawn, and what comes of them. */
const { mode, lines } = defineProps<{ mode: PictureMode; lines: OpenLines }>()
const messages = useMessages('painting')
const styles = tv(paintingTheme)()

const sides = computed<{ value: LineSide; label: string }[]>(() => [
  { value: 'inner', label: messages.value.lineInside },
  { value: 'outer', label: messages.value.lineOutside }
])
const side = computed({
  get: () => lines.side,
  set(value) {
    mode.lines = { ...lines, side: value, open: [] }
  }
})
const preview = computed({
  get: () => lines.preview,
  set(value) {
    mode.lines = { ...lines, preview: value }
  }
})
const hint = computed(() => {
  const t = messages.value
  if (lines.lines[lines.side].length > 0) return t.linesHintCorrect
  return lines.side === 'inner' ? t.linesHintInside : t.linesHintOutside
})
const started = computed(() => hasDrawn(lines))
</script>

<template>
  <div data-test-id="picture-lines-options">
    <div :class="styles.group()">
      <SegmentedControl
        v-model="side"
        :options="sides"
        :label="messages.lineSide"
        data-test-id="picture-lines-side"
      >
        <template #option="{ option }">
          <span :class="styles.lineColor()" :style="{ background: LINE_COLORS[option.value] }" />
          {{ option.label }}
        </template>
      </SegmentedControl>
      <span role="status" :class="styles.barHint()" data-test-id="picture-lines-hint">{{
        hint
      }}</span>
    </div>
    <div :class="styles.group()">
      <PictureModeSwitch
        v-model="preview"
        :label="messages.linesPreview"
        data-test-id="picture-lines-preview"
      />
      <IconButton
        :label="messages.linesBack"
        side="bottom"
        :disabled="lines.open.length === 0 && lines.past.length === 0"
        data-test-id="picture-lines-back"
        @click="mode.lines = takeBack(lines) ?? lines"
      >
        <icon-lucide-undo-2 class="size-3.5" />
      </IconButton>
      <IconButton
        :label="messages.linesStartOver"
        side="bottom"
        :disabled="!started"
        data-test-id="picture-lines-over"
        @click="mode.lines = startOver(lines)"
      >
        <icon-lucide-trash-2 class="size-3.5" />
      </IconButton>
      <IconButton
        :label="messages.linesCancel"
        side="bottom"
        data-test-id="picture-lines-cancel"
        @click="dropDrawn(mode)"
      >
        <icon-lucide-x class="size-3.5" />
      </IconButton>
      <AppButton size="xs" variant="soft" data-test-id="picture-lines-cut" @click="cutOut(mode)">
        {{ messages.cutOut }}
      </AppButton>
    </div>
  </div>
</template>
