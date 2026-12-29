<script setup lang="ts">
import { isEqual } from 'es-toolkit'
import { computed } from 'vue'

import { type Locale, useMessages, useLocale } from '@open-pencil/vue/i18n'

import { recoveryEnabled, setRecoveryEnabled } from '@/app/document/recovery/preferences'
import { setEditorMode } from '@/app/editor/simple'
import type { EditorMode } from '@/app/editor/simple/mode'
import { isRightToLeftLocale, mirrorInterfacePreference } from '@/app/i18n/direction'
import { DEFAULT_RECENT_FILES_LIMIT } from '@/app/recent-files/limit'
import { recentFilesAvailable, recentFilesLimit } from '@/app/recent-files/preferences'
import { RECENT_FILES_LIMIT_MIN, RECENT_FILES_LIMIT_MAX } from '@/app/recent-files/schema'
import {
  appPreferences,
  DEFAULT_APP_PREFERENCES,
  INTERFACE_SCALES,
  updateAccentPreference
} from '@/app/settings/preferences/store'
import { DEFAULT_THEME } from '@/app/settings/theme'
import { DEFAULT_ACCENT } from '@/app/shell/accent/palette'
import { interfaceScalePreference } from '@/app/shell/interface-scale'
import { animationPreference } from '@/app/shell/motion'
import { useAppTheme } from '@/app/shell/theme'
import { WINDOW_FRAME_CHOOSABLE, windowFramePreference } from '@/app/shell/title-bar'
import { DEFAULT_WARM_TABS } from '@/app/tabs/warm/limit'
import { warmTabs } from '@/app/tabs/warm/preference'
import { WARM_TABS_MAX, WARM_TABS_MIN } from '@/app/tabs/warm/schema'
import CredentialSettingsSection from '@/components/settings/credentials/CredentialSettingsSection.vue'
import AboutSection from '@/components/settings/general/AboutSection.vue'
import AccentColorPicker from '@/components/settings/general/AccentColorPicker.vue'
import CacheSettingsSection from '@/components/settings/general/CacheSettingsSection.vue'
import CollaborationNameSection from '@/components/settings/general/CollaborationNameSection.vue'
import SettingsGroup from '@/components/settings/layout/SettingsGroup.vue'
import SettingsRow from '@/components/settings/layout/SettingsRow.vue'
import SettingsSection from '@/components/settings/layout/SettingsSection.vue'
import PresetNumberField from '@/components/ui/input/PresetNumberField.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import SegmentedControl from '@/components/ui/select/SegmentedControl.vue'
import AppSwitch from '@/components/ui/toggle/AppSwitch.vue'
import { settingsSelectUI } from '@/theme/settings/controls'

const look = useMessages('look')
const menu = useMessages('menu')
const recovery = useMessages('recovery')
const settings = useMessages('settings')
const simpleMessages = useMessages('simple')
const { availableLocales, locale, localeLabels, setLocale } = useLocale()

const showRecentFiles = recentFilesAvailable()
const recentFilesPresets = [10, 25, 50, 100]
const recentFilesRangeMessage = computed(() =>
  settings.value.recentFilesLimitRange({ min: RECENT_FILES_LIMIT_MIN, max: RECENT_FILES_LIMIT_MAX })
)

const warmTabsPresets = [0, 3, 5, 10]
const warmTabsRangeMessage = computed(() =>
  settings.value.warmTabsRange({ min: WARM_TABS_MIN, max: WARM_TABS_MAX })
)

const { theme, resolvedTheme } = useAppTheme()

/** On stops all motion; off leaves it to the system, which may ask for less as well. */
const reduceMotion = computed({
  get: () => animationPreference.value === 'off',
  set: (reduce) => {
    animationPreference.value = reduce ? 'off' : 'system'
  }
})

const language = computed<Locale>({
  get: () => locale.value,
  set: setLocale
})

const languageOptions = availableLocales.map((value) => ({
  value,
  label: localeLabels[value]
}))

const editorMode = computed<EditorMode>({
  get: () => appPreferences.value.editor.mode,
  set: setEditorMode
})

const defaultAnimations = DEFAULT_APP_PREFERENCES.appearance.animations
const defaultWindowFrame = DEFAULT_APP_PREFERENCES.appearance.windowFrame
const defaultRecovery = DEFAULT_APP_PREFERENCES.recovery.enabled
const accentModified = computed(
  () => !isEqual(appPreferences.value.appearance.accent, DEFAULT_ACCENT)
)

const preserveUnsavedWork = computed({
  get: () => recoveryEnabled.value,
  set: setRecoveryEnabled
})
const defaultInterfaceScale = DEFAULT_APP_PREFERENCES.appearance.interfaceScale
const defaultMirror = DEFAULT_APP_PREFERENCES.appearance.mirrorInterface
const interfaceScaleOptions = computed(() => {
  const format = new Intl.NumberFormat(locale.value, { style: 'percent' })
  return INTERFACE_SCALES.map((value) => ({ value, label: format.format(value / 100) }))
})
</script>

<template>
  <section class="flex flex-col gap-6" data-test-id="settings-general-panel">
    <SettingsSection>
      <template #title>{{ menu.language }}</template>
      <template #description>{{ settings.languageDescription }}</template>
      <SettingsGroup>
        <SettingsRow as="label" :label="menu.language">
          <AppSelect
            v-model="language"
            :label="menu.language"
            :options="languageOptions"
            :ui="settingsSelectUI"
            data-test-id="settings-language"
          />
        </SettingsRow>
        <SettingsRow
          v-if="isRightToLeftLocale(locale)"
          as="label"
          :label="settings.mirrorInterface"
          :description="settings.mirrorInterfaceDescription"
          :modified="mirrorInterfacePreference !== defaultMirror"
          @reset="mirrorInterfacePreference = defaultMirror"
        >
          <AppSwitch
            v-model="mirrorInterfacePreference"
            :label="settings.mirrorInterface"
            data-test-id="settings-mirror-interface"
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>

    <SettingsSection>
      <template #title>{{ settings.appearance }}</template>
      <SettingsGroup>
        <!-- No reset: which one a person starts with depends on whether they knew the app before. -->
        <SettingsRow
          as="label"
          :label="simpleMessages.editorMode"
          :description="simpleMessages.editorModeHint"
        >
          <AppSelect
            v-model="editorMode"
            :label="simpleMessages.editorMode"
            :options="[
              { value: 'simple', label: simpleMessages.simpleMode },
              { value: 'full', label: simpleMessages.fullEditor }
            ]"
            :ui="settingsSelectUI"
            data-test-id="settings-editor-mode"
          />
        </SettingsRow>
        <SettingsRow
          :label="settings.interfaceScale"
          :description="settings.interfaceScaleDescription"
          :modified="interfaceScalePreference !== defaultInterfaceScale"
          class="flex-wrap"
          @reset="interfaceScalePreference = defaultInterfaceScale"
        >
          <AppSelect
            v-model="interfaceScalePreference"
            :label="settings.interfaceScale"
            :options="interfaceScaleOptions"
            :ui="settingsSelectUI"
            data-test-id="settings-interface-scale"
          />
        </SettingsRow>
        <SettingsRow
          :label="menu.theme"
          :description="theme === 'auto' ? look.themeFollowsSystem : undefined"
          :modified="theme !== DEFAULT_THEME"
          @reset="theme = DEFAULT_THEME"
        >
          <SegmentedControl
            :model-value="resolvedTheme"
            :label="menu.theme"
            :options="[
              { value: 'dark', label: menu.themeDark },
              { value: 'light', label: menu.themeLight }
            ]"
            data-test-id="settings-theme"
            @change="theme = $event"
          />
        </SettingsRow>
        <SettingsRow
          v-if="WINDOW_FRAME_CHOOSABLE"
          as="label"
          :label="settings.windowFrame"
          :description="settings.windowFrameDescription"
          :modified="windowFramePreference !== defaultWindowFrame"
          @reset="windowFramePreference = defaultWindowFrame"
        >
          <AppSelect
            v-model="windowFramePreference"
            :label="settings.windowFrame"
            :options="[
              { value: 'system', label: settings.windowFrameSystem },
              { value: 'compact', label: settings.windowFrameCompact }
            ]"
            :ui="settingsSelectUI"
            data-test-id="settings-window-frame"
          />
        </SettingsRow>
        <!-- The swatches go below the words once both no longer fit beside each other. -->
        <SettingsRow
          :label="settings.accentColor"
          :modified="accentModified"
          class="flex-wrap gap-y-2 *:first:basis-auto *:last:min-w-0 *:last:shrink"
          @reset="updateAccentPreference({ ...DEFAULT_ACCENT })"
        >
          <AccentColorPicker />
        </SettingsRow>
        <SettingsRow
          as="label"
          :label="look.reduceMotion"
          :description="look.reduceMotionDescription"
          :modified="animationPreference !== defaultAnimations"
          @reset="animationPreference = defaultAnimations"
        >
          <AppSwitch
            v-model="reduceMotion"
            :label="look.reduceMotion"
            data-test-id="settings-reduce-motion"
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>

    <CollaborationNameSection />

    <SettingsSection>
      <template #title>{{ recovery.settingsTitle }}</template>

      <SettingsGroup>
        <SettingsRow
          as="label"
          :label="recovery.preserveUnsavedWork"
          :description="recovery.preserveUnsavedWorkDescription"
          :modified="preserveUnsavedWork !== defaultRecovery"
          @reset="preserveUnsavedWork = defaultRecovery"
        >
          <AppSwitch
            v-model="preserveUnsavedWork"
            :label="recovery.preserveUnsavedWork"
            data-test-id="settings-recovery-enabled"
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>

    <SettingsSection v-if="showRecentFiles">
      <template #title>{{ settings.recentFiles }}</template>
      <template #description>{{ settings.recentFilesDescription }}</template>
      <SettingsGroup>
        <SettingsRow
          :label="settings.recentFilesLimit"
          class="max-sm:flex-col max-sm:items-stretch"
          :modified="recentFilesLimit !== DEFAULT_RECENT_FILES_LIMIT"
          @reset="recentFilesLimit = DEFAULT_RECENT_FILES_LIMIT"
        >
          <PresetNumberField
            v-model:number="recentFilesLimit"
            :presets="recentFilesPresets"
            :min="RECENT_FILES_LIMIT_MIN"
            :max="RECENT_FILES_LIMIT_MAX"
            :label="settings.recentFilesLimit"
            :custom-label="settings.recentFilesLimitCustom"
            :range-message="recentFilesRangeMessage"
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>

    <SettingsSection>
      <template #title>{{ settings.tabs }}</template>
      <template #description>{{ settings.tabsDescription }}</template>
      <SettingsGroup>
        <SettingsRow
          :label="settings.warmTabs"
          class="max-sm:flex-col max-sm:items-stretch"
          :modified="warmTabs !== DEFAULT_WARM_TABS"
          @reset="warmTabs = DEFAULT_WARM_TABS"
        >
          <PresetNumberField
            v-model:number="warmTabs"
            :presets="warmTabsPresets"
            :min="WARM_TABS_MIN"
            :max="WARM_TABS_MAX"
            :label="settings.warmTabs"
            :custom-label="settings.warmTabsCustom"
            :range-message="warmTabsRangeMessage"
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>

    <CacheSettingsSection />

    <CredentialSettingsSection />

    <AboutSection />
  </section>
</template>
