<script setup lang="ts">
import lockupDark from '@/assets/brand/lockup-dark.svg'
import lockupLight from '@/assets/brand/lockup-light.svg'

/**
 * The mark and the drawn name side by side, for the top bar. The drawings come from the
 * logo set and are never redrawn here; only the ink differs between the themes.
 */
const { appearance = 'dark' } = defineProps<{ appearance?: 'light' | 'dark' }>()
</script>

<template>
  <img
    :src="appearance === 'light' ? lockupLight : lockupDark"
    alt="Emboss"
    width="89"
    height="18"
    draggable="false"
    class="block h-4.5 w-auto shrink-0"
  />
</template>
