<script setup lang="ts">
import { shallowRef, watch } from 'vue'

import { testIdSelector } from '@open-pencil/vue/testing'

import { tourIndex, tourRun, tourStep, tourStepDone } from '@/app/tour'

import TourStepCard from './TourStepCard.vue'
import { useTourText } from './useTourText'

const { keyboard } = defineProps<{
  /** The person gets around with the keyboard, so the card says how to do a step with it. */
  keyboard: boolean
}>()
const CARD = testIdSelector('tour-card')
const { messages, step, place, keys, outcome } = useTourText()

/**
 * What a screen reader hears of the tour, which leaves its focus alone. Not the first step: the
 * card takes the focus then and is read as it does.
 */
const said = shallowRef('')
watch(tourRun, () => (said.value = ''))
watch([tourIndex, tourStepDone], ([index, done], [before]) => {
  if (!tourRun.value) return
  if (done) {
    const what = tourStep.value?.id === 'undo' ? [step.value.text] : []
    said.value = [messages.value.done, ...what].join(' ')
  } else if (index !== before) {
    // With the focus in the card its title takes it for the new step, and is read then.
    if (document.activeElement?.closest(CARD)) return
    const rest = tourStep.value ? [keys.value] : [messages.value.endAgain, outcome.value]
    said.value = [`${place.value}.`, `${step.value.title}.`, step.value.text, ...rest].join(' ')
  }
})
</script>

<template>
  <!-- There from the start of the first tour: a live region added with its text in it is not read. -->
  <p class="sr-only" role="status" data-test-id="tour-status">{{ said }}</p>
  <TourStepCard v-if="tourRun" :key="tourRun.tabId" :run="tourRun" :keyboard="keyboard" />
</template>
