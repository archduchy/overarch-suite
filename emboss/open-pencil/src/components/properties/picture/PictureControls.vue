<script setup lang="ts">
import { useFileDialog } from '@vueuse/core'
import { tv } from 'tailwind-variants'
import { computed, ref, useId, useTemplateRef } from 'vue'

import { DEFAULT_REMOVAL } from '@open-pencil/core/images'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { cutOutPicture, openPictureLayer, openPictureMask } from '@/app/editor/picture-mode/entry'
import { pictureMode } from '@/app/editor/picture-mode/state'
import { removeBackgrounds, reviseRemoval } from '@/app/editor/picture/background/remove'
import { isBackgroundRemoved } from '@/app/editor/picture/background/removed'
import { openCrop } from '@/app/editor/picture/crop/open'
import { bringBackOriginals, replacePicture } from '@/app/editor/picture/edits'
import { PICTURE_TYPES, readPictureFile } from '@/app/editor/picture/file'
import { forgetOriginal, hasMask, hasOriginal } from '@/app/editor/picture/recipe'
import {
  isPictureLocked,
  isPictureMoving,
  pictureStillShown,
  type ShownPicture
} from '@/app/editor/picture/shown'
import { pictureState } from '@/app/editor/picture/state'
import { layersMayChange } from '@/app/shell/commands/ask/edits/picked'
import PictureAdjustments from '@/components/properties/picture/PictureAdjustments.vue'
import PictureNotice from '@/components/properties/picture/PictureNotice.vue'
import RemovalBusy from '@/components/properties/picture/RemovalBusy.vue'
import { useKeptFocus } from '@/components/properties/picture/useKeptFocus'
import AppButton from '@/components/ui/button/AppButton.vue'
import pictureTheme from '@/theme/picture'

/** What can be done to one picture. Every action is one undo step. */
const { picture } = defineProps<{ picture: ShownPicture }>()
const store = useEditorStore()
const messages = useMessages('picture')
const styles = tv(pictureTheme)()
const state = pictureState(store)
const mode = pictureMode(store)
const modeMessages = useMessages('painting')
useKeptFocus(useTemplateRef<HTMLElement>('root'))
const hintId = useId()
const cutHintId = useId()
const adjustmentsId = useId()

const locked = computed(() => isPictureLocked(store, picture))
const viewOnly = computed(() => !layersMayChange(store))
const missing = computed(() => !store.graph.images.has(picture.hash))
const moving = computed(() => isPictureMoving(store, picture))
const fixed = computed(() => locked.value || viewOnly.value)
/**
 * What gives the layer another picture rests while this one is open for painting: painting would
 * end there and then, and pixels that are lifted would be gone.
 */
const painting = computed(() => mode.session !== null)
const resting = computed(() => fixed.value || painting.value)
/** The run is this picture's own, or another one that has to end first. */
const running = computed(() => state.run?.nodeIds.has(picture.node.id) === true)
/** Painting keeps the original too, but took no background away that could be tried again. */
const removed = computed(() => isBackgroundRemoved(store, picture))
const record = computed(() => state.records.get(picture.hash))
const masked = computed(() => hasMask(picture))
/** What was done to the picture, beside the way back. */
const outcome = computed(() => {
  if (removed.value) return messages.value.backgroundRemoved
  return masked.value ? messages.value.masked : modeMessages.value.paintedOn
})
const adjusting = ref(false)

const note = computed(() => {
  if (viewOnly.value) return messages.value.viewOnly
  if (locked.value) return messages.value.locked
  if (missing.value) return messages.value.fileMissing
  if (painting.value) return modeMessages.value.restsWhileOpen
  return null
})

function clearHole() {
  const options = record.value?.options ?? DEFAULT_REMOVAL
  void removeBackgrounds(store, [picture], { ...options, holes: true })
}

const { open: chooseFile, onChange } = useFileDialog({
  accept: PICTURE_TYPES.join(','),
  multiple: false,
  reset: true
})
onChange((files) => {
  const file = files?.[0]
  if (file) void replaceWith(file)
})
async function replaceWith(file: File) {
  const { node, hash } = picture
  const bytes = await readPictureFile(file)
  // The layer may have changed while the file was read.
  const current = bytes && pictureStillShown(store, node.id, hash)
  if (current && !painting.value) replacePicture(store, current, bytes)
}
</script>

<template>
  <div
    ref="root"
    role="group"
    tabindex="-1"
    :aria-label="messages.picture"
    :class="styles.section()"
  >
    <AppButton
      size="xs"
      variant="soft"
      :class="styles.action()"
      :disabled="fixed || missing || moving || Boolean(state.run)"
      :loading="mode.opening"
      data-test-id="picture-edit"
      @click="openPictureLayer(store, picture.node.id)"
    >
      <template #leading><icon-lucide-brush aria-hidden="true" /></template>
      {{ modeMessages.edit }}
    </AppButton>
    <PictureNotice :picture="picture" :disabled="resting" />
    <RemovalBusy v-if="state.run && running" :run="state.run" />
    <template v-else>
      <div v-if="picture.original" :class="styles.outcome()" data-test-id="picture-removed">
        <span>{{ outcome }}</span>
        <button
          type="button"
          :class="styles.textButton()"
          :disabled="resting"
          data-test-id="picture-bring-back"
          @click="bringBackOriginals(store, [picture])"
        >
          {{ messages.bringBack }}
        </button>
      </div>
      <button
        v-if="masked"
        type="button"
        :class="styles.textButton()"
        :disabled="resting || missing"
        data-test-id="picture-edit-mask"
        @click="openPictureMask(store, picture.node.id)"
      >
        {{ messages.editMask }}
      </button>
      <div v-if="record?.holeKept" :class="styles.outcome()" data-test-id="picture-hole">
        <span :class="styles.note()">{{ messages.holeKept }}</span>
        <button
          type="button"
          :class="styles.textButton()"
          :disabled="resting || Boolean(state.run)"
          data-test-id="picture-clear-hole"
          @click="clearHole"
        >
          {{ messages.clearHole }}
        </button>
      </div>
      <button
        v-if="removed"
        type="button"
        :class="styles.textButton()"
        :disabled="resting || Boolean(state.run)"
        data-test-id="picture-revise"
        @click="reviseRemoval(store, picture)"
      >
        {{ messages.notRight }}
      </button>
      <AppButton
        v-else
        size="xs"
        variant="soft"
        :class="styles.action()"
        :disabled="resting || missing || moving || Boolean(state.run)"
        :aria-describedby="hintId"
        data-test-id="picture-remove-background"
        @click="removeBackgrounds(store, [picture])"
      >
        <template #leading><icon-lucide-eraser aria-hidden="true" /></template>
        {{ messages.removeBackground }}
      </AppButton>
      <p v-if="!removed" :id="hintId" :class="styles.note()">
        {{ moving ? messages.moving : messages.removeBackgroundHint }}
      </p>
      <AppButton
        size="xs"
        variant="soft"
        :class="styles.action()"
        :disabled="resting || missing || moving || Boolean(state.run) || mode.opening"
        :aria-describedby="cutHintId"
        data-test-id="picture-cut-out"
        @click="cutOutPicture(store, picture.node.id)"
      >
        <template #leading><icon-lucide-scissors aria-hidden="true" /></template>
        {{ messages.cutOut }}
      </AppButton>
      <p :id="cutHintId" :class="styles.note()">{{ messages.cutOutHint }}</p>
    </template>

    <div :class="styles.pair()">
      <AppButton
        size="xs"
        variant="soft"
        :disabled="resting || missing"
        data-test-id="picture-crop"
        @click="openCrop(store, [picture])"
      >
        <template #leading><icon-lucide-crop aria-hidden="true" /></template>
        {{ messages.crop }}
      </AppButton>
      <AppButton
        size="xs"
        variant="soft"
        :disabled="resting"
        data-test-id="picture-replace"
        @click="chooseFile()"
      >
        <template #leading><icon-lucide-image-up aria-hidden="true" /></template>
        {{ messages.replace }}
      </AppButton>
    </div>
    <AppButton
      size="xs"
      variant="soft"
      :class="styles.action()"
      :disabled="fixed || missing"
      :aria-expanded="adjusting && !fixed"
      :aria-controls="adjustmentsId"
      data-test-id="picture-adjust"
      @click="adjusting = !adjusting"
    >
      <template #leading><icon-lucide-sliders-horizontal aria-hidden="true" /></template>
      {{ messages.adjust }}
    </AppButton>
    <PictureAdjustments
      v-if="adjusting && !fixed && !missing"
      :id="adjustmentsId"
      :picture="picture"
    />
    <button
      v-if="hasOriginal(picture)"
      type="button"
      :class="styles.textButton()"
      :disabled="resting || running"
      data-test-id="picture-forget-original"
      @click="forgetOriginal(store, picture)"
    >
      {{ messages.forgetOriginal }}
    </button>
    <p v-if="note" :class="styles.note()" data-test-id="picture-note">{{ note }}</p>
  </div>
</template>
