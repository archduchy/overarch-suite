<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { keepShownPicture, putBackPicture, recipeNotice } from '@/app/editor/picture/recipe'
import type { ShownPicture } from '@/app/editor/picture/shown'
import pictureTheme from '@/theme/picture'

/** Says when a picture is not what its mask and settings make, and what can be done about it. */
const { picture, disabled } = defineProps<{ picture: ShownPicture; disabled: boolean }>()
const store = useEditorStore()
const messages = useMessages('picture')
const styles = tv(pictureTheme)()

const notice = computed(() => recipeNotice(store, picture))
const text = computed(() => {
  const words = messages.value
  if (notice.value === 'changed-elsewhere') return words.changedElsewhere
  if (notice.value === 'newer') return words.madeNewer
  return notice.value === 'incomplete' ? words.madeIncomplete : null
})
</script>

<template>
  <div v-if="text" role="status" data-test-id="picture-notice">
    <p :class="styles.note()">{{ text }}</p>
    <div v-if="notice === 'changed-elsewhere'" :class="styles.outcome()">
      <button
        type="button"
        :class="styles.textButton()"
        :disabled="disabled"
        data-test-id="picture-put-back"
        @click="putBackPicture(store, picture)"
      >
        {{ messages.putBack }}
      </button>
      <button
        type="button"
        :class="styles.textButton()"
        :disabled="disabled"
        data-test-id="picture-keep-shown"
        @click="keepShownPicture(store, picture)"
      >
        {{ messages.keepThis }}
      </button>
    </div>
  </div>
</template>
