<script setup lang="ts">
import { computed } from 'vue'

import { WIDTH_PROFILES, type WidthProfile } from '@open-pencil/scene-graph/stroke-widths'
import { MIXED } from '@open-pencil/vue/controls/node-props'
import { useStrokeControls } from '@open-pencil/vue/controls/stroke'
import { useMessages } from '@open-pencil/vue/i18n'

import IconButton from '@/components/ui/button/IconButton.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

const { widthProfile, setWidthProfile, flipWidthProfile } = useStrokeControls()
const panels = useMessages('panels')

const labels = computed(() => ({
  UNIFORM: panels.value.widthProfileUniform,
  WEDGE: panels.value.widthProfileWedge,
  TAPER: panels.value.widthProfileTaper,
  QUARTER_TAPER: panels.value.widthProfileQuarterTaper,
  EYE: panels.value.widthProfileEye,
  MIRRORED_TAPER: panels.value.widthProfileMirroredTaper
}))
/** Widths set by hand are no profile to choose, so they show in the placeholder's place. */
const options = computed(() =>
  WIDTH_PROFILES.map((value) => ({ value, label: labels.value[value] }))
)
const chosen = computed((): WidthProfile | '' => {
  const profile = widthProfile.value?.profile
  return !profile || profile === MIXED || profile === 'CUSTOM' ? '' : profile
})
const otherwise = computed(() =>
  widthProfile.value?.profile === 'CUSTOM' ? panels.value.widthProfileCustom : panels.value.mixed
)

function choose(value: WidthProfile | '') {
  if (value) setWidthProfile(value)
}
</script>

<template>
  <PanelFieldGroup v-if="widthProfile" :label="panels.widthProfile">
    <div class="flex items-center gap-1">
      <AppSelect
        class="min-w-0 flex-1"
        :label="panels.widthProfile"
        :model-value="chosen"
        :placeholder="otherwise"
        :options="options"
        :disabled="!widthProfile.enabled"
        data-property="stroke-width-profile"
        @update:model-value="choose"
      />
      <IconButton
        :label="panels.flipWidthProfile"
        :disabled="!widthProfile.enabled || widthProfile.profile === 'UNIFORM'"
        data-property="stroke-width-profile-flip"
        @click="flipWidthProfile"
      >
        <icon-lucide-flip-horizontal-2 class="size-3.5" />
      </IconButton>
    </div>
  </PanelFieldGroup>
</template>
