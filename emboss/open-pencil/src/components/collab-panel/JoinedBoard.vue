<script setup lang="ts">
import type { BoardMembership } from '@open-pencil/collab/hosting'
import { useMessages } from '@open-pencil/vue/i18n'

import AppButton from '@/components/ui/button/AppButton.vue'

import { boardPanel } from './ui'

/** The Share panel on someone else's board: whose it is, what one may do there, and Leave. */
const { me } = defineProps<{ me: BoardMembership }>()
const emit = defineEmits<{ leave: [] }>()

const hosting = useMessages('collaboration/hosting')
const ui = boardPanel()
</script>

<template>
  <div :class="ui.root()" data-test-id="joined-board">
    <div class="flex flex-col gap-1">
      <h2 :class="ui.title()">{{ hosting.onBoardOf({ host: me.hostName }) }}</h2>
      <p :class="ui.text()" data-test-id="joined-board-role">
        {{
          me.role === 'edit'
            ? hosting.youCanEdit({ name: me.name })
            : hosting.youCanView({ name: me.name })
        }}
      </p>
      <p :class="ui.note()">
        {{ me.mayKeepCopy ? hosting.leaveKeepsCopy : hosting.leaveKeepsNothing }}
      </p>
    </div>
    <AppButton variant="outline" class="w-full" data-test-id="collab-leave" @click="emit('leave')">
      {{ hosting.leaveBoard }}
    </AppButton>
  </div>
</template>
