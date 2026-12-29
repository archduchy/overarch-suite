<script setup lang="ts">
import { RadioGroupItem, RadioGroupRoot, type AcceptableValue } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { formatStorageBytes } from '@/app/storage/format-bytes'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppDialogCancel from '@/components/ui/dialog/AppDialogCancel.vue'
import AppFormDialog from '@/components/ui/dialog/AppFormDialog.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppFormField from '@/components/ui/input/AppFormField.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import saveToTheme from '@/theme/save-to'

import type { SaveDestination, SaveToState } from './types'

const saveTo = tv(saveToTheme)

/**
 * Saving a document from this device to the storage bucket, or to one of several places when there
 * is more than one to choose from. The saved copy opens in the same tab and syncs from then
 * on; the file on this device is left as it was.
 */
const { destinations, state } = defineProps<{
  destinations: SaveDestination[]
  state: SaveToState
}>()

const open = defineModel<boolean>('open', { default: false })
const name = defineModel<string>('name', { default: '' })
/** The chosen destination's key. */
const destination = defineModel<string>('destination', { default: '' })
const emit = defineEmits<{ save: [] }>()

function chooseDestination(value: AcceptableValue) {
  if (typeof value === 'string') destination.value = value
}

const ui = saveTo()
const t = useMessages('storage')
const saving = computed(() => state.kind === 'saving')
const progress = computed(() =>
  state.kind === 'saving' && state.totalBytes > 0
    ? Math.round((state.sentBytes / state.totalBytes) * 100)
    : 0
)
const chosen = computed(() => destinations.find((entry) => entry.key === destination.value))
const errors = computed(() => ({
  offline: { heading: t.value.saveOfflineHeading, description: t.value.saveOfflineDescription },
  unavailable: { heading: t.value.saveFailedHeading, description: t.value.saveFailedDescription }
}))
</script>

<template>
  <AppFormDialog
    v-model:open="open"
    :heading="t.saveHeading"
    :description="t.saveDescription"
    @submit="emit('save')"
  >
    <fieldset :class="ui.stack()" :disabled="saving">
      <AppFormField :label="t.saveName">
        <template #default="{ id }">
          <AppInput :id="id" v-model="name" />
        </template>
      </AppFormField>

      <AppFormField :label="t.saveWhere" :label-for="false">
        <template #default="{ labelId }">
          <RadioGroupRoot
            :model-value="destination"
            :aria-labelledby="labelId"
            :class="ui.choices()"
            @update:model-value="chooseDestination"
          >
            <RadioGroupItem
              v-for="entry in destinations"
              :key="entry.key"
              :value="entry.key"
              :class="ui.choice()"
            >
              <icon-lucide-database :class="ui.choiceIcon()" />
              <span :class="ui.choiceLabel()">{{ entry.label }}</span>
              <span :class="ui.choiceMark()" aria-hidden="true" />
            </RadioGroupItem>
          </RadioGroupRoot>
        </template>
      </AppFormField>

      <div v-if="state.kind === 'saving'" :class="ui.progress()" role="status">
        <div :class="ui.progressTrack()">
          <div :class="ui.progressBar()" :style="{ width: `${progress}%` }" />
        </div>
        <span :class="ui.progressText()">
          {{
            t.saveUploading({
              sent: formatStorageBytes(state.sentBytes),
              total: formatStorageBytes(state.totalBytes)
            })
          }}
        </span>
      </div>
      <AppAlert
        v-else-if="state.kind === 'error'"
        tone="error"
        :heading="errors[state.reason].heading"
        :description="errors[state.reason].description"
      />
      <p v-else :class="ui.note()">
        {{ t.saveNote }}
      </p>
    </fieldset>
    <template #footer>
      <AppDialogCancel />
      <AppButton
        type="submit"
        color="primary"
        variant="solid"
        :loading="saving"
        :disabled="!name.trim() || !chosen"
      >
        {{ t.saveAction }}
      </AppButton>
    </template>
  </AppFormDialog>
</template>
