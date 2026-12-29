<script setup lang="ts">
import { usePrototypeBackground } from '@open-pencil/vue/controls/page-prototype'
import { useMessages } from '@open-pencil/vue/i18n'

import ColorInput from '@/components/ColorPicker/ColorInput.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'

/** The colour around the page's playing prototypes. */
const messages = useMessages('prototype')
const { color, setOpacity, pick, commit, cancel } = usePrototypeBackground()
</script>

<template>
  <PanelFieldGroup :label="messages.prototypeBackground">
    <ColorInput
      class="w-full flex-none"
      editable
      :color="color"
      :opacity="color.a"
      :opacity-label="messages.prototypeBackgroundOpacity"
      data-test-id="prototype-background"
      @update="pick"
      @update:opacity="setOpacity"
      @commit="commit"
      @cancel="cancel"
    />
  </PanelFieldGroup>
</template>
