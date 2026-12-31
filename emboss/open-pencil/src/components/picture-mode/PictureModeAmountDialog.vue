<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, ref } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { removeFringe } from '@/app/editor/picture-mode/cleanup'
import { changeSelection, type AskedAmount } from '@/app/editor/picture-mode/selection'
import type { PictureMode } from '@/app/editor/picture-mode/state'
import NumberField from '@/components/inputs/NumberField.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppDialogCancel from '@/components/ui/dialog/AppDialogCancel.vue'
import AppFormDialog from '@/components/ui/dialog/AppFormDialog.vue'
import paintingTheme from '@/theme/painting'

import { answerKeys } from './tab-order'

/** Asks by how many pixels the selection or the edge of the picture is changed. */
const { mode } = defineProps<{ mode: PictureMode }>()
const changing = defineModel<AskedAmount | null>({ required: true })
const messages = useMessages('painting')
const styles = tv(paintingTheme)()
const LARGEST = 250
const WIDEST_FRINGE = 30
const amount = ref(4)
const largest = computed(() => (changing.value === 'fringe' ? WIDEST_FRINGE : LARGEST))
const open = computed({
  get: () => changing.value !== null,
  set(shown) {
    if (!shown) changing.value = null
  }
})
const heading = computed(() => {
  const t = messages.value
  if (changing.value === 'fringe') return t.fringeTitle
  if (changing.value === 'grow') return t.growTitle
  return changing.value === 'shrink' ? t.shrinkTitle : t.featherTitle
})

function apply() {
  const change = changing.value
  changing.value = null
  if (change === 'fringe') void removeFringe(mode, Math.min(amount.value, WIDEST_FRINGE))
  else if (change) changeSelection(mode, change, amount.value)
}
</script>

<template>
  <AppFormDialog v-model:open="open" :heading="heading" @submit="apply">
    <label :class="styles.field()" @keydown.capture="answerKeys($event, () => (open = false))">
      <span aria-hidden="true">{{ messages.byPixels }}</span>
      <NumberField
        v-model="amount"
        autofocus
        :min="1"
        :max="largest"
        :aria-label="messages.byPixels"
        data-test-id="picture-amount"
      />
    </label>
    <template #footer>
      <AppDialogCancel />
      <AppButton type="submit" variant="solid" color="primary" data-test-id="picture-amount-apply">
        {{ messages.apply }}
      </AppButton>
    </template>
  </AppFormDialog>
</template>
