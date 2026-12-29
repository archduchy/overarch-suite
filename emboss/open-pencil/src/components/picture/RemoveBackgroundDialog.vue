<script setup lang="ts">
import { useObjectUrl } from '@vueuse/core'
import { SliderRange, SliderRoot, SliderThumb, SliderTrack } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed, useId } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { useRemovalPreview } from '@/app/editor/picture/background/preview'
import { applyPreview, refusalMessage } from '@/app/editor/picture/background/remove'
import { pictureState } from '@/app/editor/picture/state'
import { useImageFill } from '@/components/fill-picker/useImageFill'
import AppButton from '@/components/ui/button/AppButton.vue'
import { AppDialogCancel, AppFormDialog } from '@/components/ui/dialog'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppSwitch from '@/components/ui/toggle/AppSwitch.vue'
import pictureTheme from '@/theme/picture'

/**
 * Shows a background removal before it is made, when the result is worth a look: how much goes is
 * a slider, and holes go only when asked for. The document changes when the person says Remove.
 */
const store = useEditorStore()
const messages = useMessages('picture')
const styles = tv(pictureTheme)()
const state = pictureState(store)
const { shown, options, outcome, error, working, current } = useRemovalPreview(store)
const strengthHintId = useId()
const holesHintId = useId()

const open = computed({
  get: () => state.preview !== null,
  set: (value) => {
    if (!value) state.preview = null
  }
})

const done = computed(() => (outcome.value?.status === 'done' ? outcome.value : null))
const { url: sourceURL } = useImageFill(() => shown.value?.source)
const cutOutURL = useObjectUrl(
  computed(() => (done.value ? new Blob([done.value.png], { type: 'image/png' }) : null))
)
const notice = computed(() => {
  if (outcome.value?.status === 'refused') return refusalMessage(outcome.value.reason)
  switch (done.value?.doubt) {
    case 'uneven':
      return messages.value.doubtUneven
    case 'faint':
      return messages.value.doubtFaint
    case 'shaded':
      return messages.value.doubtShaded
    default:
      return null
  }
})
const alt = computed(() =>
  done.value
    ? messages.value.previewOf({ share: Math.round(done.value.removed * 100) })
    : messages.value.original
)
const ready = computed(() => done.value !== null && current.value && !working.value)

const strength = computed(() => Math.round(options.strength * 100))
function setStrength(value: number | undefined) {
  if (value !== undefined) options.strength = value / 100
}

function apply() {
  const preview = state.preview
  if (!preview || !done.value || !ready.value) return
  applyPreview(store, preview, { ...options }, done.value)
  open.value = false
}
</script>

<template>
  <AppFormDialog
    v-model:open="open"
    :heading="messages.previewTitle"
    :description="messages.previewIntro"
    :error="error"
    data-test-id="picture-removal-dialog"
    @submit="apply"
  >
    <AppAlert v-if="notice" tone="warning" :heading="notice" />
    <div :class="styles.stage()">
      <img
        v-if="cutOutURL ?? sourceURL"
        :src="cutOutURL ?? sourceURL"
        :alt="alt"
        :class="styles.preview()"
        data-test-id="picture-removal-preview"
      />
      <span v-if="working" role="status" :class="styles.veil()">
        <icon-lucide-loader-circle :class="styles.spinner()" aria-hidden="true" />
        {{ messages.working }}
      </span>
    </div>
    <div>
      <div :class="styles.sliderRow()">
        <span aria-hidden="true">{{ messages.strength }}</span>
        <SliderRoot
          :model-value="[strength]"
          :min="0"
          :max="100"
          :step="5"
          :class="styles.slider()"
          @update:model-value="(values) => setStrength(values?.[0])"
        >
          <SliderTrack :class="styles.sliderTrack()">
            <SliderRange :class="styles.sliderRange()" />
          </SliderTrack>
          <SliderThumb
            :aria-label="messages.strength"
            :aria-describedby="strengthHintId"
            :class="styles.sliderThumb()"
            data-test-id="picture-removal-strength"
          />
        </SliderRoot>
        <span class="w-8 text-end tabular-nums" aria-hidden="true">{{ strength }}</span>
      </div>
      <p :id="strengthHintId" :class="styles.note()">{{ messages.strengthHint }}</p>
    </div>
    <div>
      <div :class="styles.switchRow()">
        <span aria-hidden="true">{{ messages.holes }}</span>
        <AppSwitch
          v-model="options.holes"
          :label="messages.holes"
          :aria-describedby="holesHintId"
          data-test-id="picture-removal-holes"
        />
      </div>
      <p :id="holesHintId" :class="styles.note()">{{ messages.holesHint }}</p>
    </div>
    <template #footer>
      <AppDialogCancel />
      <AppButton
        type="submit"
        variant="solid"
        color="primary"
        :disabled="!ready"
        data-test-id="picture-removal-apply"
      >
        {{ messages.remove }}
      </AppButton>
    </template>
  </AppFormDialog>
</template>
