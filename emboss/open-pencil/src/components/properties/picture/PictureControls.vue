<script setup lang="ts">
import { useFileDialog } from '@vueuse/core'
import { tv } from 'tailwind-variants'
import { computed, ref, useId, useTemplateRef } from 'vue'

import { DEFAULT_REMOVAL } from '@open-pencil/core/images'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { removeBackgrounds, reviseRemoval } from '@/app/editor/picture/background/remove'
import { openCrop } from '@/app/editor/picture/crop/open'
import { bringBackOriginals, replacePicture } from '@/app/editor/picture/edits'
import { PICTURE_TYPES, readPictureFile } from '@/app/editor/picture/file'
import {
  isPictureLocked,
  isPictureMoving,
  pictureStillShown,
  type ShownPicture
} from '@/app/editor/picture/shown'
import { pictureState } from '@/app/editor/picture/state'
import { layersMayChange } from '@/app/shell/commands/ask/edits/picked'
import PictureAdjustments from '@/components/properties/picture/PictureAdjustments.vue'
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
useKeptFocus(useTemplateRef<HTMLElement>('root'))
const hintId = useId()
const adjustmentsId = useId()

const locked = computed(() => isPictureLocked(store, picture))
const viewOnly = computed(() => !layersMayChange(store))
const missing = computed(() => !store.graph.images.has(picture.hash))
const moving = computed(() => isPictureMoving(store, picture))
const fixed = computed(() => locked.value || viewOnly.value)
/** The run is this picture's own, or another one that has to end first. */
const running = computed(() => state.run?.nodeIds.has(picture.node.id) === true)
const record = computed(() => state.records.get(picture.hash))
const adjusting = ref(false)

const note = computed(() => {
  if (viewOnly.value) return messages.value.viewOnly
  if (locked.value) return messages.value.locked
  if (missing.value) return messages.value.fileMissing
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
  if (current) replacePicture(store, current, bytes)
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
    <RemovalBusy v-if="state.run && running" :run="state.run" />
    <template v-else-if="picture.original">
      <div :class="styles.outcome()" data-test-id="picture-removed">
        <span>{{ messages.backgroundRemoved }}</span>
        <button
          type="button"
          :class="styles.textButton()"
          :disabled="fixed"
          data-test-id="picture-bring-back"
          @click="bringBackOriginals(store, [picture])"
        >
          {{ messages.bringBack }}
        </button>
      </div>
      <div v-if="record?.holeKept" :class="styles.outcome()" data-test-id="picture-hole">
        <span :class="styles.note()">{{ messages.holeKept }}</span>
        <button
          type="button"
          :class="styles.textButton()"
          :disabled="fixed || Boolean(state.run)"
          data-test-id="picture-clear-hole"
          @click="clearHole"
        >
          {{ messages.clearHole }}
        </button>
      </div>
      <button
        type="button"
        :class="styles.textButton()"
        :disabled="fixed || Boolean(state.run)"
        data-test-id="picture-revise"
        @click="reviseRemoval(store, picture)"
      >
        {{ messages.notRight }}
      </button>
    </template>
    <template v-else>
      <AppButton
        size="xs"
        variant="soft"
        :class="styles.action()"
        :disabled="fixed || missing || moving || Boolean(state.run)"
        :aria-describedby="hintId"
        data-test-id="picture-remove-background"
        @click="removeBackgrounds(store, [picture])"
      >
        <template #leading><icon-lucide-eraser aria-hidden="true" /></template>
        {{ messages.removeBackground }}
      </AppButton>
      <p :id="hintId" :class="styles.note()">
        {{ moving ? messages.moving : messages.removeBackgroundHint }}
      </p>
    </template>

    <div :class="styles.pair()">
      <AppButton
        size="xs"
        variant="soft"
        :disabled="fixed || missing"
        data-test-id="picture-crop"
        @click="openCrop(store, [picture])"
      >
        <template #leading><icon-lucide-crop aria-hidden="true" /></template>
        {{ messages.crop }}
      </AppButton>
      <AppButton
        size="xs"
        variant="soft"
        :disabled="fixed"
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
    <p v-if="note" :class="styles.note()" data-test-id="picture-note">{{ note }}</p>
  </div>
</template>
