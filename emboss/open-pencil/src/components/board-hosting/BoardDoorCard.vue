<script setup lang="ts">
import { tv } from 'tailwind-variants'

import { useMessages } from '@open-pencil/vue/i18n'

import AppButton from '@/components/ui/button/AppButton.vue'
import doorCardTheme from '@/theme/collaboration/door-card'

const doorCard = tv(doorCardTheme)

/** Someone who opened a board's link and waits for its host to let them in. */
const { name, board } = defineProps<{ name: string; board: string }>()
const emit = defineEmits<{ admit: []; decline: [] }>()

const hosting = useMessages('collaboration/hosting')
const ui = doorCard()
</script>

<template>
  <div :class="ui.root()" data-test-id="board-door-card">
    <icon-lucide-user-plus :class="ui.icon()" aria-hidden="true" />
    <div :class="ui.content()">
      <span :class="ui.title()">{{ hosting.wantsToJoin({ name }) }}</span>
      <span :class="ui.description()">{{ hosting.onBoard({ board }) }}</span>
    </div>
    <AppButton data-test-id="board-door-decline" @click="emit('decline')">
      {{ hosting.decline }}
    </AppButton>
    <AppButton
      color="primary"
      variant="solid"
      data-test-id="board-door-admit"
      @click="emit('admit')"
    >
      {{ hosting.letIn }}
    </AppButton>
  </div>
</template>
