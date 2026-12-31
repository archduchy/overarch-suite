<script setup lang="ts">
import { PopoverContent, PopoverPortal, PopoverTrigger } from 'reka-ui'
import { tv } from 'tailwind-variants'

import { useMessages } from '@open-pencil/vue/i18n'

import IconButton from '@/components/ui/button/IconButton.vue'
import AppPopoverRoot from '@/components/ui/overlay/AppPopoverRoot.vue'
import { usePopoverUI } from '@/components/ui/overlay/popover'
import paintingTheme from '@/theme/painting'

/** The options of a tool that are needed less often, or others behind a button of their own. */
const { label } = defineProps<{ label?: string }>()
defineOptions({ inheritAttrs: false })
defineSlots<{ default(): unknown; icon?(): unknown }>()
const messages = useMessages('painting')
const popover = usePopoverUI({ content: tv(paintingTheme)().more() })

/** The list itself takes the keyboard: a focused number would be changed by the next key. */
function focusList(event: Event) {
  // The event comes from the box that places the list, which takes no focus itself.
  const { target } = event
  const list = target instanceof Element && target.querySelector<HTMLElement>('[role="dialog"]')
  if (!list) return
  event.preventDefault()
  list.focus({ preventScroll: true })
}
</script>

<template>
  <AppPopoverRoot>
    <PopoverTrigger as-child>
      <IconButton
        :label="label ?? messages.more"
        side="bottom"
        data-test-id="picture-mode-more"
        v-bind="$attrs"
      >
        <slot name="icon"><icon-lucide-sliders-horizontal class="size-3.5" /></slot>
      </IconButton>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        side="bottom"
        align="end"
        :side-offset="8"
        :collision-padding="8"
        :aria-label="label ?? messages.more"
        :class="popover.content"
        @open-auto-focus="focusList"
      >
        <slot />
      </PopoverContent>
    </PopoverPortal>
  </AppPopoverRoot>
</template>
