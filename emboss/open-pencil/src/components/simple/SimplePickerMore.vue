<script setup lang="ts">
import { tv } from 'tailwind-variants'

import { useMessages } from '@open-pencil/vue/i18n'

import AppCollapsible from '@/components/ui/collapsible/AppCollapsible.vue'
import simplePaintTheme from '@/theme/simple/paint'

/** What a picker of the simple editor keeps out of the way, opened in place. */
defineSlots<{ default(): unknown }>()

const messages = useMessages('simple')
const styles = tv(simplePaintTheme)()
</script>

<template>
  <AppCollapsible
    :label="messages.more"
    :class="styles.more()"
    :ui="{ trigger: styles.moreTrigger() }"
    data-test-id="simple-picker-more"
  >
    <div :class="styles.moreBody()">
      <slot />
    </div>
  </AppCollapsible>
</template>
