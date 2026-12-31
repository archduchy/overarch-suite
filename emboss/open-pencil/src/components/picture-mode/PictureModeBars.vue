<script setup lang="ts">
import { computed } from 'vue'

import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'

import { useEditorStore } from '@/app/editor/active-store'
import { useMaskColors } from '@/app/editor/picture-mode/colors'
import { useToolbarCanvasRoom } from '@/app/editor/toolbar/dock'

import PictureModeOptions from './PictureModeOptions.vue'
import PictureModeToolbar from './PictureModeToolbar.vue'

/** The bars of picture mode, which take the place of the editor's own toolbar. */
const { isMobile } = useViewportKind()
useToolbarCanvasRoom(useEditorStore(), { side: 'bottom', align: 'center' })
useMaskColors()
const mobile = computed(() => isMobile.value)
</script>

<template>
  <PictureModeOptions :mobile="mobile" />
  <PictureModeToolbar :mobile="mobile" />
</template>
