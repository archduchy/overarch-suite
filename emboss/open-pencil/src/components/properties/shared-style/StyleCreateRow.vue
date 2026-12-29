<script setup lang="ts">
import { useMessages } from '@open-pencil/vue/i18n'

import AppActionRow from '@/components/ui/list/AppActionRow.vue'

/** The row under a style picker's list that makes a style of what is selected. */
const messages = useMessages('panels/styles')
</script>

<template>
  <AppActionRow data-test-id="create-style">
    <template #leading><icon-lucide-plus class="size-3.5" /></template>
    {{ messages.createStyle }}
  </AppActionRow>
</template>
