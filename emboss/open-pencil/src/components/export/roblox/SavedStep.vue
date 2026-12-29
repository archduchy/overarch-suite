<script setup lang="ts">
import { uniq } from 'es-toolkit'
import { computed } from 'vue'

import type { RobloxNote, RobloxNoteKind } from '@open-pencil/core/io/formats/roblox'
import { useMessages } from '@open-pencil/vue/i18n'

import type { MadeScreen } from '@/app/document/export/roblox/save'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'

/** What came of the export: how to use it, why its pictures are empty, and what looks different. */
const { made, downloaded } = defineProps<{
  made: MadeScreen
  /** Whether the zip went to the browser's downloads. */
  downloaded: boolean
}>()
const messages = useMessages('roblox')

const NOTE_TEXTS = {
  'text-as-picture': 'noteTextAsPicture',
  'large-text-as-picture': 'noteLargeText',
  'no-italic': 'noteNoItalic',
  'blend-as-picture': 'noteBlend',
  'picture-shrunk': 'noteShrunk',
  'hidden-left-out': 'noteHidden',
  'look-as-picture': 'noteLook',
  'in-background': 'noteBackground'
} as const satisfies Record<RobloxNoteKind, keyof typeof messages.value>

/** So a design with many layers does not fill the dialog with their names. */
const MOST_NAMES = 4

function layerNames({ layers }: RobloxNote): string {
  const names = uniq(layers.map(({ name }) => name))
  const shown = names.slice(0, MOST_NAMES).join(', ')
  if (names.length <= MOST_NAMES) return shown
  return messages.value.andMore({ layers: shown, count: names.length - MOST_NAMES })
}

const pictures = computed(() => made.screen.pictures.length)
const swaps = computed(() =>
  made.screen.swaps.map(({ from, to }) =>
    messages.value.swappedFont({ from, to: made.roblox.fontWords(to) })
  )
)
const notes = computed(() =>
  made.screen.notes.map((note) =>
    messages.value[NOTE_TEXTS[note.kind]]({ layers: layerNames(note) })
  )
)
</script>

<template>
  <AppAlert tone="success" :heading="messages.saved">
    <p v-if="downloaded" data-test-id="roblox-downloads">{{ messages.savedDownloads }}</p>
    <p>{{ messages.savedHint }}</p>
  </AppAlert>
  <AppAlert
    v-if="pictures > 0"
    :heading="messages.picturesEmpty(pictures)"
    :description="messages.picturesEmptyHint"
    data-test-id="roblox-pictures-empty"
  />
  <p v-else class="text-xs text-surface">{{ messages.noPictures }}</p>
  <section v-if="swaps.length > 0" class="text-xs text-surface" data-test-id="roblox-swaps">
    <h3 class="font-semibold">{{ messages.swappedFonts }}</h3>
    <ul class="mt-1 list-disc ps-5">
      <li v-for="swap in swaps" :key="swap">{{ swap }}</li>
    </ul>
  </section>
  <section class="text-xs text-surface" data-test-id="roblox-notes">
    <h3 class="font-semibold">{{ messages.goodToKnow }}</h3>
    <ul class="mt-1 list-disc ps-5">
      <li v-for="note in notes" :key="note" class="wrap-anywhere">{{ note }}</li>
      <li data-test-id="roblox-no-buttons">{{ messages.buttonsArePictures }}</li>
      <li>{{ messages.notTried }}</li>
    </ul>
  </section>
</template>
