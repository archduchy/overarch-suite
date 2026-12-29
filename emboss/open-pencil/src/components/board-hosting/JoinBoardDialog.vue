<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import {
  canTryAgain,
  closeJoinDialog,
  forgetJoinProblem,
  joinBoard,
  joinStep,
  submitJoinText
} from '@/app/collab/hosting/join'
import { joinDialogShown } from '@/app/collab/hosting/question'
import { useCollabIdentity } from '@/app/collab/identity'
import { endText, joiningText } from '@/components/collab-room/texts'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppDialogBody from '@/components/ui/dialog/AppDialogBody.vue'
import AppDialogFooter from '@/components/ui/dialog/AppDialogFooter.vue'
import AppDialogHeader from '@/components/ui/dialog/AppDialogHeader.vue'
import AppDialogRoot from '@/components/ui/dialog/AppDialogRoot.vue'
import AppFormField from '@/components/ui/input/AppFormField.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import { useHeldContent } from '@/components/ui/overlay/held'

import { problemText } from './problems'

/**
 * Joining someone's board: the link, then the question, which comes before anything is contacted,
 * then how far it has got until the board opens in a tab of its own. A clicked link starts at the
 * question. Closing the dialog on the way gives the visit up.
 */
const common = useMessages('common')
const messages = useMessages('collaboration')
const hosting = useMessages('collaboration/hosting')
const identity = useCollabIdentity()
const step = useHeldContent(joinStep)
const field = useTemplateRef('field')

const pasted = ref('')
const name = ref('')
watch(joinStep, (next, previous) => {
  if (next?.step === 'confirm' && previous?.step !== 'confirm') {
    name.value = identity.hasChosenName.value ? identity.name.value : ''
  }
  // The link holds the board's secret, so the field forgets it as soon as it has served.
  if (next?.step !== 'paste') pasted.value = ''
})

const heading = computed(() => {
  const shown = step.value
  if (shown?.step === 'joining') return joiningText(hosting.value, shown.state, name.value).title
  if (shown?.step === 'ended') return hosting.value.endedTitle
  return shown?.step === 'confirm' ? hosting.value.confirmTitle : hosting.value.joinBoard
})
const description = computed(() => {
  const shown = step.value
  if (shown?.step === 'joining') {
    return joiningText(hosting.value, shown.state, identity.name.value).description
  }
  if (shown?.step === 'ended') return endText(hosting.value, shown.reason)
  return shown?.step === 'confirm'
    ? hosting.value.confirmDescription
    : hosting.value.joinDescription
})
const over = computed(() =>
  step.value?.step === 'joining' && step.value.state.phase === 'over' ? step.value.state : null
)

function updateOpen(open: boolean) {
  if (!open) closeJoinDialog()
}

function focusField(event: Event) {
  if (!field.value) return
  event.preventDefault()
  field.value.focus()
}

function submitLink() {
  if (pasted.value.trim()) submitJoinText(pasted.value)
}

function confirm() {
  const chosen = name.value.trim()
  if (chosen && chosen !== identity.name.value) identity.setName(chosen)
  joinBoard()
}
</script>

<template>
  <AppDialogRoot
    :open="joinDialogShown"
    size="sm"
    @update:open="updateOpen"
    @open-auto-focus="focusField"
  >
    <AppDialogHeader
      :heading="heading"
      :description="description"
      :ui="{ header: 'border-b-0 pb-0' }"
    />

    <AppDialogBody v-if="step?.step === 'paste'" :ui="{ body: 'pt-3' }">
      <form novalidate data-test-id="join-board-paste" @submit.prevent="submitLink">
        <AppFormField
          v-slot="{ id, invalid, describedBy }"
          :label="hosting.boardLink"
          label-hidden
          :error="step.problem && problemText(hosting, step.problem)"
        >
          <div class="flex items-center gap-1.5">
            <AppInput
              :id="id"
              ref="field"
              v-model="pasted"
              autocomplete="off"
              spellcheck="false"
              class="min-w-0 flex-1"
              data-test-id="join-board-link"
              :placeholder="hosting.linkPlaceholder"
              :state="invalid ? 'invalid' : 'idle'"
              :aria-invalid="invalid"
              :aria-describedby="describedBy"
              @update:model-value="forgetJoinProblem"
            />
            <AppButton
              type="submit"
              color="primary"
              variant="solid"
              data-test-id="join-board-continue"
              :disabled="!pasted.trim()"
            >
              {{ hosting.continueJoining }}
            </AppButton>
          </div>
        </AppFormField>
      </form>
    </AppDialogBody>

    <template v-else-if="step?.step === 'confirm'">
      <AppDialogBody :ui="{ body: 'flex flex-col gap-3 pt-3' }">
        <AppFormField v-slot="{ id }" :label="messages.yourName">
          <AppInput
            :id="id"
            v-model="name"
            data-test-id="join-board-name"
            :placeholder="identity.name.value"
            @enter="confirm"
          />
        </AppFormField>
        <p class="text-2xs leading-relaxed text-muted">{{ hosting.networkNote }}</p>
      </AppDialogBody>
      <AppDialogFooter>
        <AppButton variant="outline" @click="closeJoinDialog">{{ common.cancel }}</AppButton>
        <AppButton
          color="primary"
          variant="solid"
          data-test-id="join-board-confirm"
          @click="confirm"
        >
          {{ hosting.joinNow }}
        </AppButton>
      </AppDialogFooter>
    </template>

    <AppDialogFooter
      v-else-if="step?.step === 'joining'"
      class="mt-3"
      :data-phase="step.state.phase"
      data-test-id="join-board-progress"
    >
      <template v-if="!over" #start>
        <icon-lucide-loader-circle
          class="size-4 animate-spin text-muted motion-reduce:animate-none"
          aria-hidden="true"
        />
      </template>
      <AppButton variant="outline" @click="closeJoinDialog">
        {{ over ? common.close : common.cancel }}
      </AppButton>
      <AppButton
        v-if="over && canTryAgain(over.reason)"
        color="primary"
        variant="solid"
        data-test-id="join-board-retry"
        @click="joinBoard()"
      >
        {{ hosting.tryAgain }}
      </AppButton>
    </AppDialogFooter>

    <template v-else-if="step?.step === 'ended'">
      <AppDialogBody :ui="{ body: 'pt-2' }">
        <p class="text-xs text-muted" data-test-id="join-board-ended">
          {{ hosting.endedBoard({ host: step.hostName }) }}
        </p>
      </AppDialogBody>
      <AppDialogFooter>
        <AppButton color="primary" variant="solid" @click="closeJoinDialog">
          {{ common.close }}
        </AppButton>
      </AppDialogFooter>
    </template>
  </AppDialogRoot>
</template>
