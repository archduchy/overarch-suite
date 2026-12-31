<script setup lang="ts">
import { useCollabPanelContext } from '@/components/collab-panel/context'

import HostBoard from './HostBoard.vue'
import HostedBoard from './HostedBoard.vue'
import JoinedBoard from './JoinedBoard.vue'

/** What Share shows: how to host this document, the board it is hosted as, or whose board it is. */
const collab = useCollabPanelContext()
</script>

<template>
  <HostedBoard
    v-if="collab.hosted"
    :host="collab.hosted.host"
    :state="collab.hosted.state.value"
    :name="collab.state.localName"
    @stop="collab.stopHosting"
    @make-room="collab.makeRoom"
    @remove="collab.removePerson"
  />
  <JoinedBoard v-else-if="collab.joined" :me="collab.joined.me.value" @leave="collab.leaveBoard" />
  <HostBoard
    v-else
    v-model:name="collab.nameDraft"
    :placeholder="collab.state.localName"
    :starting="collab.startingToHost"
    :earlier="collab.earlierPictures"
    @host="collab.hostBoard"
    @join="collab.openJoinDialog"
    @clean-copy="collab.saveCleanCopy"
  />
</template>
