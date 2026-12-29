<script setup lang="ts">
import { computed } from 'vue'

import { hostedBoards } from '@/app/collab/hosting/host'

import BoardDoorCard from './BoardDoorCard.vue'

/** More than these wait in the Share panel, so a crowd never covers the canvas. */
const MOST_SHOWN = 3

/** Everyone waiting to come onto a board hosted here, whichever tab is in front. */
const waiting = computed(() =>
  hostedBoards()
    .flatMap(({ store, host, state }) =>
      state.value.waiting.map((person) => ({
        person,
        host,
        board: store.state.documentName
      }))
    )
    .slice(0, MOST_SHOWN)
)
</script>

<template>
  <div
    class="pointer-events-none fixed inset-x-0 top-16 z-40 flex flex-col max-md:top-24 items-center gap-2 px-4"
    role="status"
    aria-live="polite"
  >
    <BoardDoorCard
      v-for="{ person, host, board } in waiting"
      :key="person.id"
      :name="person.name"
      :board="board"
      @admit="host.admit(person.id)"
      @decline="host.decline(person.id)"
    />
  </div>
</template>
