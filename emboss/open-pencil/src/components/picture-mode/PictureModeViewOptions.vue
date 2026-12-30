<script setup lang="ts">
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { pictureMode } from '@/app/editor/picture-mode/state'
import { showActualSize, showWholePicture } from '@/app/editor/picture-mode/view'
import AppButton from '@/components/ui/button/AppButton.vue'

/** The hand and the zoom. */
const store = useEditorStore()
const mode = pictureMode(store)
const messages = useMessages('painting')
</script>

<template>
  <AppButton
    size="xs"
    variant="soft"
    data-test-id="picture-actual-size"
    @click="mode.session && showActualSize(store, mode.session)"
  >
    {{ messages.actualSize }}
  </AppButton>
  <AppButton
    size="xs"
    variant="soft"
    data-test-id="picture-whole"
    @click="mode.session && showWholePicture(store, mode.session)"
  >
    {{ messages.fitPicture }}
  </AppButton>
</template>
