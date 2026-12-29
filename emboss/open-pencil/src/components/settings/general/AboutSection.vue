<script setup lang="ts">
// The licence of the app this one is based on, which asks to be kept with every copy.
import license from '/LICENSE?raw'

import { useMessages } from '@open-pencil/vue/i18n'

import { APP_VERSION } from '@/app/runtime/version'
import SettingsDisclosure from '@/components/settings/layout/SettingsDisclosure.vue'
import SettingsGroup from '@/components/settings/layout/SettingsGroup.vue'
import SettingsRow from '@/components/settings/layout/SettingsRow.vue'
import SettingsSection from '@/components/settings/layout/SettingsSection.vue'

const settings = useMessages('settings')
const copyright = license.split('\n').find((line) => line.startsWith('Copyright'))
</script>

<template>
  <SettingsSection data-test-id="settings-about">
    <template #title>{{ settings.about }}</template>
    <SettingsGroup>
      <SettingsRow :label="settings.aboutVersion">
        <span class="text-xs text-muted tabular-nums">{{ APP_VERSION }}</span>
      </SettingsRow>
      <SettingsRow :label="settings.aboutCredit" :description="copyright" />
    </SettingsGroup>
    <SettingsDisclosure>
      <template #label>{{ settings.aboutLicense }}</template>
      <pre class="text-xs whitespace-pre-wrap text-muted" dir="ltr" data-test-id="about-license">{{
        license
      }}</pre>
    </SettingsDisclosure>
  </SettingsSection>
</template>
