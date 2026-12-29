<script setup lang="ts">
import { useMessages } from '@open-pencil/vue/i18n'

import AppButton from '@/components/ui/button/AppButton.vue'
import AppFormField from '@/components/ui/input/AppFormField.vue'
import AppInput from '@/components/ui/input/AppInput.vue'

import { boardPanel } from './ui'

/** The Share panel of a document on no board: what hosting is, and what it contacts. */
const { placeholder, starting = false } = defineProps<{
  /** The generated name others see while the person has none of their own. */
  placeholder: string
  starting?: boolean
}>()
const emit = defineEmits<{ host: []; join: [] }>()
const name = defineModel<string>('name', { required: true })

const messages = useMessages('collaboration')
const hosting = useMessages('collaboration/hosting')
const ui = boardPanel()
</script>

<template>
  <div :class="ui.root()" data-test-id="host-board">
    <div class="flex flex-col gap-1">
      <h2 :class="ui.title()">{{ hosting.hostTitle }}</h2>
      <p :class="ui.text()">{{ hosting.hostDescription }}</p>
    </div>
    <AppFormField v-slot="{ id }" :label="messages.yourName">
      <AppInput
        :id="id"
        v-model="name"
        data-test-id="collab-name-input"
        :placeholder="placeholder"
        @enter="emit('host')"
      />
    </AppFormField>
    <AppButton
      size="md"
      color="primary"
      variant="solid"
      class="w-full"
      data-test-id="collab-host-board"
      :loading="starting"
      @click="emit('host')"
    >
      {{ hosting.hostBoard }}
    </AppButton>
    <p :class="ui.note()">{{ hosting.networkNote }}</p>
    <button
      type="button"
      :class="ui.link()"
      data-test-id="collab-join-instead"
      @click="emit('join')"
    >
      {{ hosting.joinInstead }}
    </button>
  </div>
</template>
