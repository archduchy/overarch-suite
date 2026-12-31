<script setup lang="ts">
import { useEditorStore } from '@/app/editor/active-store'

import BoardNotice from './BoardNotice.vue'
import RoomScreen from './RoomScreen.vue'
import { useBoardTab } from './useBoardTab'

/** Someone else's board in this tab: its screen while it is on the way, or what to know. */
const board = useBoardTab(useEditorStore())
</script>

<template>
  <RoomScreen
    v-if="board.pending.value"
    :host-name="board.hostName.value"
    :connection="board.connection.value"
    @leave="board.leave"
  />
  <BoardNotice
    v-else-if="board.notice.value"
    :notice="board.notice.value"
    @leave="board.leave"
    @dismiss="board.dismiss"
  />
</template>
