<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'
import IconSubtract from '~icons/lucide/squares-subtract'
import IconUnite from '~icons/lucide/squares-unite'

import { useMessages } from '@open-pencil/vue/i18n'

import {
  LARGEST_QUICK_BRUSH,
  pictureSettings,
  type PictureSettings
} from '@/app/editor/picture-mode/settings'
import SegmentedControl from '@/components/ui/select/SegmentedControl.vue'
import paintingTheme from '@/theme/painting'

import PictureModeMore from './PictureModeMore.vue'
import PictureModeNumber from './PictureModeNumber.vue'
import PictureModeSwitch from './PictureModeSwitch.vue'

/** The brush that selects what looks alike. */
type How = PictureSettings['quick']['how']
const messages = useMessages('painting')
const styles = tv(paintingTheme)()
const { quick, select } = pictureSettings
const ICONS = { add: IconUnite, subtract: IconSubtract } satisfies Record<How, unknown>
const options = computed<{ value: How; label: string }[]>(() => [
  { value: 'add', label: messages.value.addSelection },
  { value: 'subtract', label: messages.value.subtractSelection }
])
</script>

<template>
  <div :class="styles.group()">
    <SegmentedControl
      v-model="quick.how"
      :options="options"
      :label="messages.selectionMode"
      tooltips
      data-test-id="picture-quick-how"
    >
      <template #option="{ option }">
        <component :is="ICONS[option.value]" class="size-3.5" />
      </template>
    </SegmentedControl>
    <PictureModeNumber
      v-model="quick.size"
      :label="messages.size"
      :min="1"
      :max="LARGEST_QUICK_BRUSH"
      :class="styles.number()"
      data-test-id="picture-option-size"
    />
    <PictureModeNumber
      v-model="quick.tolerance"
      :max="255"
      :label="messages.tolerance"
      :class="styles.number()"
      data-test-id="picture-option-tolerance"
    />
    <PictureModeMore>
      <PictureModeNumber
        v-model="quick.spread"
        :max="250"
        :label="messages.spread"
        data-test-id="picture-option-spread"
      />
      <PictureModeSwitch v-model="select.soft" :label="messages.softEdge" />
    </PictureModeMore>
  </div>
</template>
