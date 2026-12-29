<script setup lang="ts">
import { isOwnWindow } from '@/app/shell/own-window/link'
import { tabBarIsTitleBar, titleBarRowStyle, windowButtonsShown } from '@/app/shell/title-bar'

const ownWindow = isOwnWindow()
</script>

<!--
  A modal dialog's overlay covers the tab bar, which on the desktop and in Emboss's own window is
  the title bar, so the window would not move while a dialog is open. This strip keeps the title-bar
  row draggable above the overlay and below the dialog. It shows only while a dialog overlay is on the page, and the
  dialog does not count a press on it as one outside (`AppDialogRoot.vue`).
-->
<template>
  <div
    v-if="ownWindow || (tabBarIsTitleBar && windowButtonsShown)"
    data-tauri-drag-region
    data-slot="title-bar-drag-strip"
    aria-hidden="true"
    class="pointer-events-auto fixed inset-x-0 top-0 z-45 hidden h-10.5 [body:has([data-slot$=dialog-overlay])_&]:block"
    :style="ownWindow ? undefined : titleBarRowStyle"
  />
</template>
