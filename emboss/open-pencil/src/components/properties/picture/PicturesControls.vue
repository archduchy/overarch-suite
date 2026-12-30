<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, useId, useTemplateRef } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { removeBackgrounds } from '@/app/editor/picture/background/remove'
import { isBackgroundRemoved } from '@/app/editor/picture/background/removed'
import { bringBackOriginals } from '@/app/editor/picture/edits'
import { isPictureLocked, isPictureMoving, type ShownPicture } from '@/app/editor/picture/shown'
import { pictureState } from '@/app/editor/picture/state'
import { layersMayChange } from '@/app/shell/commands/ask/edits/picked'
import RemovalBusy from '@/components/properties/picture/RemovalBusy.vue'
import { useKeptFocus } from '@/components/properties/picture/useKeptFocus'
import AppButton from '@/components/ui/button/AppButton.vue'
import pictureTheme from '@/theme/picture'

/** What can be done to several pictures at once, each as one undo step for all of them. */
const { pictures } = defineProps<{ pictures: readonly ShownPicture[] }>()
const store = useEditorStore()
const messages = useMessages('picture')
const styles = tv(pictureTheme)()
const state = pictureState(store)
const hintId = useId()
useKeptFocus(useTemplateRef<HTMLElement>('root'))

const free = computed(() => pictures.filter((picture) => !isPictureLocked(store, picture)))
const removable = computed(() =>
  free.value.filter((picture) => !isBackgroundRemoved(store, picture))
)
const whole = computed(() => removable.value.filter((picture) => !isPictureMoving(store, picture)))
const edited = computed(() => free.value.filter((picture) => picture.original))

/** How many of the pictures a button is for: "(3)", or "(1 of 3)" when it leaves some out. */
const removeLabel = computed(() => {
  const count = whole.value.length
  const all = pictures.length
  return count < all
    ? messages.value.removeBackgroundSome({ count, all })
    : messages.value.removeBackgroundOf({ count })
})
const bringBackLabel = computed(() => {
  const count = edited.value.length
  const all = pictures.length
  return count < all
    ? messages.value.bringBackSome({ count, all })
    : messages.value.bringBackOf({ count })
})

/** Why a picture is left out of a button, then what works on one picture only. */
const notes = computed(() => {
  const words = messages.value
  if (!layersMayChange(store)) return [words.viewOnly]
  const removes = whole.value.length > 0
  const moves = removable.value.length > whole.value.length
  return [
    ...(free.value.length < pictures.length ? [words.someLocked] : []),
    ...(removes && removable.value.length < free.value.length ? [words.someDone] : []),
    ...(removes && moves ? [words.someMoving] : []),
    words.oneAtATime
  ]
})
const fixed = computed(() => !layersMayChange(store) || Boolean(state.run))
</script>

<template>
  <div
    ref="root"
    role="group"
    tabindex="-1"
    :aria-label="messages.picture"
    :class="styles.section()"
  >
    <RemovalBusy v-if="state.run" :run="state.run" />
    <AppButton
      v-else-if="whole.length > 0"
      :aria-describedby="hintId"
      size="xs"
      variant="soft"
      :class="styles.action()"
      :disabled="fixed"
      data-test-id="picture-remove-background"
      @click="removeBackgrounds(store, whole)"
    >
      {{ removeLabel }}
    </AppButton>
    <p v-if="!state.run && whole.length > 0" :id="hintId" :class="styles.note()">
      {{ messages.removeBackgroundHint }}
    </p>
    <AppButton
      v-if="edited.length > 0"
      size="xs"
      variant="soft"
      :class="styles.action()"
      :disabled="fixed"
      data-test-id="picture-bring-back"
      @click="bringBackOriginals(store, edited)"
    >
      {{ bringBackLabel }}
    </AppButton>
    <p v-for="note in notes" :key="note" :class="styles.note()" data-test-id="pictures-note">
      {{ note }}
    </p>
  </div>
</template>
