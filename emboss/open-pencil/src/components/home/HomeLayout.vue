<script setup lang="ts">
/**
 * The home tab: where documents come from on the side, what is there in the middle. Phones get
 * no sidebar; their header names the location instead.
 */
import { provideChrome } from '@/components/ui/chrome/scope'

const chrome = provideChrome()
</script>

<template>
  <div v-bind="chrome" class="flex min-h-0 flex-1 bg-canvas text-surface">
    <div class="hidden md:flex">
      <slot name="sidebar" />
    </div>
    <main class="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
      <div class="mx-auto flex w-full max-w-[97.5rem] flex-col px-4 pt-5 pb-10 sm:px-7">
        <slot />
      </div>
    </main>
  </div>
</template>
