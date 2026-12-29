<script setup lang="ts">
import { computed } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { applyNudgeAmounts } from '@/app/settings/preferences/apply'
import { appPreferences, DEFAULT_APP_PREFERENCES } from '@/app/settings/preferences/store'
import SettingsGroup from '@/components/settings/layout/SettingsGroup.vue'
import SettingsRow from '@/components/settings/layout/SettingsRow.vue'
import SettingsSection from '@/components/settings/layout/SettingsSection.vue'
import AppInput from '@/components/ui/input/AppInput.vue'

const settings = useMessages('settings')
const defaults = DEFAULT_APP_PREFERENCES.editing.nudge

/** A nudge amount; an empty, zero, or negative entry is left out, keeping the last one. */
function amount(key: 'small' | 'big') {
  return computed<number>({
    get: () => appPreferences.value.editing.nudge[key],
    set: (value) => {
      const next = Number(value)
      if (Number.isFinite(next) && next > 0) applyNudgeAmounts({ [key]: next })
    }
  })
}

const rows = [
  { key: 'small', label: 'nudgeSmall', value: amount('small') },
  { key: 'big', label: 'nudgeBig', value: amount('big') }
] as const
</script>

<template>
  <SettingsSection>
    <template #title>{{ settings.nudge }}</template>
    <template #description>{{ settings.nudgeDescription }}</template>

    <SettingsGroup>
      <SettingsRow
        v-for="row in rows"
        :key="row.key"
        :label="settings[row.label]"
        :modified="row.value.value !== defaults[row.key]"
        @reset="row.value.value = defaults[row.key]"
      >
        <AppInput
          v-model="row.value.value"
          class="w-20"
          type="number"
          :min="0"
          :aria-label="settings[row.label]"
          :data-test-id="`settings-nudge-${row.key}`"
        />
      </SettingsRow>
    </SettingsGroup>
  </SettingsSection>
</template>
