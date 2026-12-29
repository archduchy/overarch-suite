<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, nextTick, onMounted, useId, useTemplateRef, watch } from 'vue'

import { animationsEnabled } from '@/app/shell/motion'
import {
  doTourStep,
  keepTourDocument,
  nextTourStep,
  previousTourStep,
  showTourTarget,
  stopTour,
  tourIndex,
  tourStep,
  tourStepDone,
  tourTooNarrow,
  type TourRun
} from '@/app/tour'
import AppButton from '@/components/ui/button/AppButton.vue'
import { provideChrome } from '@/components/ui/chrome/scope'
import theme from '@/theme/tour/card'

import { useTourAdvance } from './useTourAdvance'
import { useTourPlace } from './useTourPlace'
import { useTourText } from './useTourText'

const { run, keyboard } = defineProps<{
  run: TourRun
  /** The person gets around without a mouse, so the card says how. */
  keyboard: boolean
}>()

const styles = tv(theme)()
const chrome = provideChrome()
const { messages, step, place: progress, keys, outcome } = useTourText()
const card = useTemplateRef<HTMLElement>('card')
const title = useTemplateRef<HTMLElement>('title')
const actions = useTemplateRef<HTMLElement>('actions')
const textId = useId()
const titleId = useId()
const { place, width, ring, ringOver, state, gliding } = useTourPlace(run, card)
useTourAdvance(run)

const text = computed(() => {
  if (tourTooNarrow.value) return messages.value.narrow
  if (tourStepDone.value) return step.value.text
  if (state.value === 'hidden') return messages.value.missing
  if (state.value === 'gone') return messages.value.gone
  return step.value.text
})
const guiding = computed(() => state.value === 'shown' && !tourTooNarrow.value)

/** Room between what the ring is around and the ring. */
const RING_ROOM = 4
/** The line itself, which stays in the window around something at its edge. */
const RING_LINE = 2
const ringStyle = computed(() => {
  const around = ring.value
  if (!around) return null
  const left = Math.max(around.x - RING_ROOM, RING_LINE)
  const top = Math.max(around.y - RING_ROOM, RING_LINE)
  const right = Math.min(around.x + around.width + RING_ROOM, window.innerWidth - RING_LINE)
  const bottom = Math.min(around.y + around.height + RING_ROOM, window.innerHeight - RING_LINE)
  return {
    left: `${left}px`,
    top: `${top}px`,
    width: `${right - left}px`,
    height: `${bottom - top}px`
  }
})

// The person asked for the tour, so it starts with them; from then on the focus is theirs.
onMounted(() => title.value?.focus({ preventScroll: true }))
// From then on only a focus in the card is moved: to the title of a new step, which is read as it
// takes it, and from a button that goes away to Next or the title.
watch(
  [tourIndex, tourStepDone, state, tourTooNarrow],
  async ([index], [before]) => {
    if (!card.value?.contains(document.activeElement)) return
    await nextTick()
    if (index === before && card.value?.contains(document.activeElement)) return
    const next = index === before && tourStepDone.value ? actions.value?.lastElementChild : null
    const to = next instanceof HTMLElement ? next : title.value
    to?.focus({ preventScroll: true })
  },
  { flush: 'pre' }
)
</script>

<template>
  <div
    v-if="ringStyle"
    data-test-id="tour-ring"
    :class="styles.ring({ over: ringOver })"
    :style="ringStyle"
  />
  <section
    ref="card"
    v-bind="chrome"
    data-test-id="tour-card"
    :data-step="tourStep?.id ?? 'end'"
    :data-target="state"
    :data-gliding="(gliding && animationsEnabled) || undefined"
    :aria-labelledby="titleId"
    :class="styles.root()"
    :style="{
      left: '0',
      top: '0',
      width: `${width}px`,
      translate: place ? `${place.x}px ${place.y}px` : undefined
    }"
    @keydown.esc.stop.prevent="stopTour"
  >
    <div :class="styles.top()">
      <span>{{ progress }}</span>
      <span v-if="tourStepDone" :class="styles.done()" data-test-id="tour-step-done">
        <icon-lucide-check :class="styles.doneIcon()" />
        {{ messages.done }}
      </span>
      <AppButton
        v-if="tourStep && !tourTooNarrow"
        variant="link"
        :class="styles.stop()"
        data-test-id="tour-stop"
        @click="stopTour"
      >
        {{ messages.stop }}
      </AppButton>
    </div>
    <h2
      :id="titleId"
      ref="title"
      tabindex="-1"
      data-tour-title
      :aria-describedby="textId"
      :class="styles.title()"
    >
      {{ step.title }}
    </h2>
    <div :id="textId" class="flex flex-col gap-1.5">
      <p :class="styles.text()">{{ text }}</p>
      <!-- Always there for a screen reader, whose clicks may look like a mouse's. -->
      <p v-if="guiding && keys" :class="keyboard ? styles.hint() : 'sr-only'">{{ keys }}</p>
      <p v-if="guiding && tourIndex === 0" :class="styles.hint()">{{ messages.practice }}</p>
      <template v-if="!tourStep">
        <p :class="styles.text()">{{ messages.endAgain }}</p>
        <p :class="styles.hint()" data-test-id="tour-outcome">{{ outcome }}</p>
      </template>
    </div>
    <div ref="actions" :class="styles.actions()">
      <template v-if="tourStep && !tourTooNarrow">
        <AppButton
          v-if="tourIndex > 0"
          size="md"
          :class="styles.first()"
          data-test-id="tour-back"
          @click="previousTourStep"
        >
          {{ messages.back }}
        </AppButton>
        <span v-else :class="styles.first()" />
        <AppButton
          v-if="tourStepDone"
          color="primary"
          variant="solid"
          size="md"
          data-test-id="tour-next"
          @click="nextTourStep"
        >
          {{ messages.next }}
        </AppButton>
        <template v-else>
          <AppButton
            variant="link"
            :class="styles.skip()"
            data-test-id="tour-skip"
            @click="nextTourStep"
          >
            {{ messages.skip }}
          </AppButton>
          <AppButton v-if="guiding" size="md" data-test-id="tour-do" @click="doTourStep">
            {{ messages.doIt }}
          </AppButton>
          <AppButton
            v-else-if="state === 'hidden'"
            size="md"
            data-test-id="tour-show"
            @click="showTourTarget"
          >
            {{ messages.showIt }}
          </AppButton>
        </template>
      </template>
      <template v-else>
        <AppButton
          v-if="!tourStep && run.store.state.practice"
          size="md"
          :class="styles.first()"
          data-test-id="tour-keep"
          @click="keepTourDocument"
        >
          {{ messages.keep }}
        </AppButton>
        <AppButton
          color="primary"
          variant="solid"
          size="md"
          data-test-id="tour-close"
          @click="stopTour"
        >
          {{ tourStep ? messages.stop : messages.close }}
        </AppButton>
      </template>
    </div>
  </section>
</template>
