<script setup lang="ts">
/** The tour, offered to who has not taken it or put the offer away. */
import { tv } from 'tailwind-variants'
import { computed, nextTick } from 'vue'

import { formatShortcut } from '@open-pencil/vue/editor/commands'
import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'
import { useMessages } from '@open-pencil/vue/i18n'

import { appPreferences, updateTourState } from '@/app/settings/preferences/store'
import { focusTarget, shownPlace } from '@/app/shell/reveal'
import { toast } from '@/app/shell/ui'
import { takeTour } from '@/app/tour/take'
import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import theme from '@/theme/tour/offer'

const styles = tv(theme)()
const messages = useMessages('tour')
const { isMobile } = useViewportKind()
const offered = computed(
  () => appPreferences.value.onboarding.tour === 'pending' && !isMobile.value
)

/** Puts the offer away for good; the keyboard goes on with what is below it. */
async function dismiss() {
  updateTourState('dismissed')
  toast.info(messages.value.offerDismissed({ search: formatShortcut('Mod+K') ?? '' }))
  await nextTick()
  const next = shownPlace({ testId: 'home-starts' })
  if (next) focusTarget(next)?.focus({ preventScroll: true })
}
</script>

<template>
  <section
    v-if="offered"
    data-test-id="tour-offer"
    :aria-label="messages.card"
    :class="styles.root()"
  >
    <p :class="styles.text()">
      <strong :class="styles.lead()">{{ messages.offer }}</strong>
      {{ messages.offerDetail }}
    </p>
    <div :class="styles.actions()">
      <AppButton variant="soft" size="md" data-test-id="tour-offer-start" @click="takeTour">
        {{ messages.take }}
      </AppButton>
      <IconButton :label="messages.offerDismiss" data-test-id="tour-offer-dismiss" @click="dismiss">
        <icon-lucide-x class="size-3.5" />
      </IconButton>
    </div>
  </section>
</template>
