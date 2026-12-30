<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, reactive } from 'vue'

import { MAX_PICTURE_PIXELS, MAX_PICTURE_SIDE } from '@open-pencil/core/pixels'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { createEmptyPicture } from '@/app/editor/picture-mode/new'
import { pictureMode } from '@/app/editor/picture-mode/state'
import NumberField from '@/components/inputs/NumberField.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppDialogCancel from '@/components/ui/dialog/AppDialogCancel.vue'
import AppFormDialog from '@/components/ui/dialog/AppFormDialog.vue'
import paintingTheme from '@/theme/painting'

import { answerKeys } from './tab-order'

/** Asks how large a new empty picture is. */
const store = useEditorStore()
const mode = pictureMode(store)
const messages = useMessages('painting')
const styles = tv(paintingTheme)()
const size = reactive({ width: 512, height: 512 })
const SIDES = ['width', 'height'] as const

const error = computed(() =>
  size.width * size.height > MAX_PICTURE_PIXELS
    ? messages.value.tooLarge({ side: MAX_PICTURE_SIDE, total: MAX_PICTURE_PIXELS / 1_000_000 })
    : null
)

function create() {
  if (error.value) return
  mode.creating = false
  void createEmptyPicture(store, { ...size })
}
</script>

<template>
  <AppFormDialog
    v-model:open="mode.creating"
    :heading="messages.newTitle"
    :description="messages.newDescription"
    :error="error"
    @submit="create"
  >
    <div
      :class="styles.fields()"
      @keydown.capture="answerKeys($event, () => (mode.creating = false))"
    >
      <label v-for="side in SIDES" :key="side" :class="styles.field()">
        <span aria-hidden="true">{{ messages[side] }}</span>
        <NumberField
          v-model="size[side]"
          :autofocus="side === 'width'"
          :min="1"
          :max="MAX_PICTURE_SIDE"
          :aria-label="messages[side]"
          :data-test-id="`picture-new-${side}`"
        />
      </label>
    </div>
    <template #footer>
      <AppDialogCancel />
      <AppButton type="submit" variant="solid" color="primary" data-test-id="picture-new-create">
        {{ messages.create }}
      </AppButton>
    </template>
  </AppFormDialog>
</template>
