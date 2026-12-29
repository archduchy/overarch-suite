<script setup lang="ts">
import BoardNotice from './BoardNotice.vue'
import RoomScreen from './RoomScreen.vue'
import { useBoardTab } from './useBoardTab'

/** Someone else's board in the active tab: its screen while it is on the way, or what to know. */
const board = useBoardTab()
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
