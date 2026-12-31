<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import type { GradientShape } from '@open-pencil/pixels'
import { useMessages } from '@open-pencil/vue/i18n'

import { pictureSettings } from '@/app/editor/picture-mode/settings'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import type { AppSelectOption } from '@/components/ui/select/select'
import paintingTheme from '@/theme/painting'

import PictureModeMore from './PictureModeMore.vue'
import PictureModeNumber from './PictureModeNumber.vue'
import PictureModeSwitch from './PictureModeSwitch.vue'

/** The bucket and the gradient. */
const { tool } = defineProps<{ tool: 'bucket' | 'gradient' }>()
const messages = useMessages('painting')
const styles = tv(paintingTheme)()
const { bucket, gradient } = pictureSettings
const shapes = computed<AppSelectOption<GradientShape>[]>(() => [
  { value: 'line', label: messages.value.gradientLine },
  { value: 'circle', label: messages.value.gradientCircle },
  { value: 'angle', label: messages.value.gradientAngle },
  { value: 'mirrored', label: messages.value.gradientMirrored },
  { value: 'diamond', label: messages.value.gradientDiamond }
])
</script>

<template>
  <div v-if="tool === 'bucket'" :class="styles.group()">
    <PictureModeNumber
      v-model="bucket.tolerance"
      :max="255"
      :label="messages.tolerance"
      :class="styles.number()"
      data-test-id="picture-option-tolerance"
    />
    <PictureModeNumber
      v-model="bucket.opacity"
      share
      :label="messages.opacity"
      :class="styles.number()"
      data-test-id="picture-option-opacity"
    />
    <PictureModeMore>
      <PictureModeSwitch v-model="bucket.contiguous" :label="messages.contiguous" />
      <PictureModeSwitch v-model="bucket.soft" :label="messages.softEdge" />
    </PictureModeMore>
  </div>
  <div v-else :class="styles.group()">
    <AppSelect
      v-model="gradient.shape"
      :label="messages.gradientShape"
      :options="shapes"
      data-test-id="picture-option-shape"
    />
    <PictureModeNumber
      v-model="gradient.opacity"
      share
      :label="messages.opacity"
      :class="styles.number()"
      data-test-id="picture-option-opacity"
    />
    <PictureModeMore>
      <PictureModeSwitch v-model="gradient.fade" :label="messages.gradientFade" />
      <PictureModeSwitch v-model="gradient.reverse" :label="messages.gradientReverse" />
    </PictureModeMore>
  </div>
</template>
