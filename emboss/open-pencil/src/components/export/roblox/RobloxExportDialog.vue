<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'

import type { RobloxBackgroundMode, RobloxTextMode } from '@open-pencil/core/io/formats/roblox'
import { errorMessage } from '@open-pencil/std/errors'
import { useMessages } from '@open-pencil/vue/i18n'

import {
  offersOneBackground,
  startingBackground,
  usePictureCounts
} from '@/app/document/export/roblox/counts'
import { robloxExportOpen } from '@/app/document/export/roblox/dialog'
import { usePastedNumbers } from '@/app/document/export/roblox/pasted'
import {
  loadRoblox,
  makeScreen,
  saveFilledScreen,
  saveScreen,
  type MadeScreen
} from '@/app/document/export/roblox/save'
import { screenChoices, type ScreenChoices } from '@/app/document/export/roblox/screens'
import { useEditorStore } from '@/app/editor/active-store'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppDialogBody from '@/components/ui/dialog/AppDialogBody.vue'
import AppDialogFooter from '@/components/ui/dialog/AppDialogFooter.vue'
import AppDialogHeader from '@/components/ui/dialog/AppDialogHeader.vue'
import AppDialogRoot from '@/components/ui/dialog/AppDialogRoot.vue'

import ChooseStep from './ChooseStep.vue'
import FillStep from './FillStep.vue'
import SavedStep from './SavedStep.vue'

/**
 * File → Export for Roblox…: which screen and how, then the zip is saved and the dialog tells what
 * came of it. "Fill in the pictures" takes the numbers Roblox gave the pictures, also in a later
 * visit, and saves the Studio file again with them. The design is only read.
 */
type Step = 'choose' | 'saved' | 'fill'

const messages = useMessages('roblox')
const store = useEditorStore()

const step = ref<Step>('choose')
const choices = shallowRef<ScreenChoices>({ screens: [], first: null })
const screenId = ref('')
const text = ref<RobloxTextMode>('text')
const scale = ref<1 | 2>(2)
const {
  counts,
  latest,
  failure,
  start: startCounting,
  stop: stopCounting,
  settled: counted
} = usePictureCounts()
/** What the person chose; until then the better start for the screen. */
const chosenBackground = ref<RobloxBackgroundMode | null>(null)
const background = computed<RobloxBackgroundMode>({
  get: () => {
    if (!latest.value || !offersOneBackground(latest.value)) return 'parts'
    return chosenBackground.value ?? startingBackground(latest.value)
  },
  set: (value) => {
    chosenBackground.value = value
  }
})
const made = shallowRef<MadeScreen | null>(null)
const ids = shallowRef<ReadonlyMap<string, string>>(new Map())
const busy = ref<'save' | 'fill' | null>(null)
const error = ref<string | null>(null)
/** Why the chosen screen has nothing to export, found while its pictures were counted. */
const problem = ref<string | null>(null)
const canExport = computed(() => screenId.value !== '' && problem.value === null)
/** Set once the chosen screen turned out to have no pictures to fill in. */
const nothingToFill = ref(false)
const filledSaved = ref(false)
/** Whether the last file saved went to the browser's downloads. */
const downloaded = ref(false)
const { pasted, passing, open: openPasted } = usePastedNumbers()
/** Counts the dialog's visits, so work begun in an earlier one no longer speaks for it. */
let visit = 0

watch(
  robloxExportOpen,
  (open) => {
    visit++
    busy.value = null
    if (!open) {
      void stopCounting()
      return
    }
    const { graph, state } = store
    choices.value = screenChoices(graph, state.currentPageId, state.selectedIds)
    screenId.value = choices.value.first ?? ''
    step.value = 'choose'
    chosenBackground.value = null
    made.value = null
    ids.value = new Map()
    error.value = null
    nothingToFill.value = false
    filledSaved.value = false
    countPictures()
  },
  { immediate: true }
)

function countPictures() {
  problem.value = null
  if (!screenId.value) return
  startCounting(store.graph, { nodeId: screenId.value, text: text.value, scale: scale.value })
}

watch([screenId, text, scale], () => {
  if (robloxExportOpen.value && step.value === 'choose') countPictures()
})
watch([screenId, text, scale, background], () => {
  nothingToFill.value = false
})

watch(failure, async (cause) => {
  problem.value = null
  const why = cause === null ? null : await whyNothingShows(cause)
  if (failure.value === cause) problem.value = why
})

watch(ids, () => {
  filledSaved.value = false
})

const heading = computed(() =>
  step.value === 'fill' ? messages.value.fillHeading : messages.value.heading
)
const description = computed(() =>
  step.value === 'fill' ? messages.value.fillDescription : messages.value.description
)

const NOTHING_SHOWN = {
  'color-hidden': 'nothingShownColor',
  'layers-hidden': 'nothingShownLayers',
  empty: 'nothingShownEmpty'
} as const

/** What to do about a layer that shows nothing, or null when `cause` is something else. */
async function whyNothingShows(cause: unknown): Promise<string | null> {
  const roblox = await loadRoblox().catch(() => null)
  if (!roblox || !(cause instanceof roblox.NothingShownError)) return null
  return messages.value[NOTHING_SHOWN[cause.reason]]({ layer: cause.layer })
}

/** Runs one of the dialog's jobs, showing why it failed. */
async function run(kind: 'save' | 'fill', job: (current: () => boolean) => Promise<void>) {
  if (busy.value) return
  const mine = visit
  const current = () => mine === visit
  busy.value = kind
  error.value = null
  try {
    await job(current)
  } catch (cause) {
    const why = await whyNothingShows(cause)
    if (!current()) return
    if (why) problem.value = why
    else error.value = messages.value.failed({ error: errorMessage(cause) })
  } finally {
    if (current()) {
      busy.value = null
      // The person stayed, and the count had made way for the job.
      if (step.value === 'choose' && !counts.value && !problem.value) countPictures()
    }
  }
}

async function make() {
  await counted(chosenBackground.value !== null)
  const options = { text: text.value, background: background.value, scale: scale.value }
  return makeScreen(store.graph, screenId.value, options)
}

function exportScreen() {
  return run('save', async (current) => {
    const result = await make()
    if (!current()) return
    downloaded.value = false
    const saved = await saveScreen(result, () => {
      downloaded.value = true
    })
    if (!saved || !current()) return
    made.value = result
    step.value = 'saved'
  })
}

/** The pictures' numbers come after a while in Studio, so this step also opens straight away. */
function fillPictures() {
  return run('fill', async (current) => {
    const result = made.value ?? (await make())
    if (!current()) return
    nothingToFill.value = result.screen.pictures.length === 0
    if (nothingToFill.value) return
    made.value = result
    openPasted(store.graph, screenId.value, result)
    step.value = 'fill'
  })
}

function saveFilled() {
  return run('save', async (current) => {
    if (!made.value) return
    downloaded.value = false
    const saved = await saveFilledScreen(made.value, ids.value, () => {
      downloaded.value = true
    })
    if (current() && saved) filledSaved.value = true
  })
}

function back() {
  step.value = 'choose'
  made.value = null
  error.value = null
  if (!counts.value) countPictures()
}
</script>

<template>
  <AppDialogRoot v-model:open="robloxExportOpen" size="md">
    <AppDialogHeader :heading="heading" :description="description" />
    <AppDialogBody :ui="{ body: 'flex flex-col gap-4' }" data-test-id="roblox-export">
      <ChooseStep
        v-if="step === 'choose'"
        v-model:screen="screenId"
        v-model:text="text"
        v-model:background="background"
        v-model:scale="scale"
        :screens="choices.screens"
        :counts="counts"
        :latest="latest"
        :counting="failure === null"
        :problem="problem"
      />
      <SavedStep v-else-if="step === 'saved' && made" :made="made" :downloaded="downloaded" />
      <FillStep
        v-else-if="made"
        v-model:pasted="pasted"
        :made="made"
        :downloaded="downloaded"
        :saved="filledSaved"
        :passing="passing"
        @update:ids="(next) => (ids = next)"
      />
      <p v-if="error" class="text-xs text-error" role="alert">{{ error }}</p>
      <p v-if="nothingToFill" class="text-xs text-surface" role="status">
        {{ messages.noPictures }}
      </p>
      <p class="sr-only" role="status">{{ busy ? messages.making : '' }}</p>
    </AppDialogBody>
    <AppDialogFooter v-if="step !== 'choose' || canExport">
      <template v-if="step !== 'choose'" #start>
        <AppButton data-test-id="roblox-back" @click="back">{{ messages.back }}</AppButton>
      </template>
      <AppButton
        v-if="step !== 'fill' && (step === 'choose' || made?.screen.pictures.length)"
        data-test-id="roblox-fill"
        :disabled="busy === 'save'"
        :loading="busy === 'fill'"
        :color="step === 'saved' ? 'primary' : undefined"
        :variant="step === 'saved' ? 'solid' : undefined"
        @click="fillPictures"
      >
        {{ messages.fillIn }}
      </AppButton>
      <AppButton
        v-if="step === 'choose'"
        color="primary"
        variant="solid"
        data-test-id="roblox-save"
        :disabled="busy === 'fill'"
        :loading="busy === 'save'"
        @click="exportScreen"
      >
        {{ messages.save }}
      </AppButton>
      <AppButton
        v-else-if="step === 'fill'"
        color="primary"
        variant="solid"
        data-test-id="roblox-save-filled"
        :disabled="ids.size === 0"
        :loading="busy === 'save'"
        @click="saveFilled"
      >
        {{ messages.saveFilled }}
      </AppButton>
    </AppDialogFooter>
  </AppDialogRoot>
</template>
