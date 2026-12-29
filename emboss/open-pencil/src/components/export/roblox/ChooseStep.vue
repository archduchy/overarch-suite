<script setup lang="ts">
import { computed } from 'vue'

import type { RobloxBackgroundMode, RobloxTextMode } from '@open-pencil/core/io/formats/roblox'
import { useMessages } from '@open-pencil/vue/i18n'

import { offersOneBackground, type PictureCounts } from '@/app/document/export/roblox/counts'
import type { ScreenChoice } from '@/app/document/export/roblox/screens'
import AppFormField from '@/components/ui/input/AppFormField.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import SegmentedControl from '@/components/ui/select/SegmentedControl.vue'

/**
 * Which screen goes to Roblox, whether its text stays text and its background becomes one, and how
 * sharp its pictures are. A choice that would change nothing is not offered.
 */
const {
  screens,
  counts,
  latest,
  problem = null
} = defineProps<{
  screens: ScreenChoice[]
  /** What pictures each way makes, or null while they are counted or where they cannot be. */
  counts: PictureCounts | null
  /** The screen's last counts, which choices to offer goes by meanwhile. */
  latest: PictureCounts | null
  /** Why the chosen screen has nothing to export, in place of its choices. */
  problem?: string | null
  counting: boolean
}>()
const screen = defineModel<string>('screen', { required: true })
const text = defineModel<RobloxTextMode>('text', { required: true })
const background = defineModel<RobloxBackgroundMode>('background', { required: true })
const scale = defineModel<1 | 2>('scale', { required: true })

const messages = useMessages('roblox')

const screenOptions = computed(() =>
  screens.map(({ id, name, selected }) => ({
    value: id,
    label: selected ? messages.value.selectedLayer({ name }) : name
  }))
)
const textOptions = computed(() => [
  { value: 'text' as const, label: messages.value.textStays },
  { value: 'pictures' as const, label: messages.value.textBecomesPictures }
])
const backgroundOptions = computed(() => [
  { value: 'one' as const, label: messages.value.backgroundOne },
  { value: 'parts' as const, label: messages.value.backgroundParts }
])
const offersBackground = computed(() => latest !== null && offersOneBackground(latest))
const backgroundLines = computed(
  () =>
    counts && [
      {
        mode: 'one' as const,
        label: messages.value.backgroundOne,
        line: messages.value.backgroundOneHint(counts.one.pictures)
      },
      {
        mode: 'parts' as const,
        label: messages.value.backgroundParts,
        line: messages.value.backgroundPartsHint(counts.parts.pictures)
      }
    ]
)
const pictures = computed(() => counts?.[background.value].pictures)
const doubling = computed(() => latest?.[background.value].doubling)
const sizeOptions = computed(() => [
  { value: '1' as const, label: messages.value.normalSize },
  { value: '2' as const, label: messages.value.doubleSize }
])
const size = computed({
  get: () => (scale.value === 1 ? '1' : '2'),
  set: (value: '1' | '2') => {
    scale.value = value === '1' ? 1 : 2
  }
})
</script>

<template>
  <p v-if="screens.length === 0" class="text-xs text-surface" data-test-id="roblox-no-screen">
    {{ messages.noScreen }}
  </p>
  <template v-else>
    <AppFormField :label="messages.screen" :label-for="false">
      <AppSelect
        v-model="screen"
        size="md"
        :label="messages.screen"
        :options="screenOptions"
        data-test-id="roblox-screen"
      />
    </AppFormField>
    <p v-if="problem" class="text-xs text-surface" role="alert" data-test-id="roblox-nothing">
      {{ problem }}
    </p>
    <template v-else>
      <AppFormField
        :label="messages.text"
        :label-for="false"
        :hint="text === 'text' ? messages.textStaysHint : messages.textBecomesPicturesHint"
      >
        <SegmentedControl
          v-model="text"
          :options="textOptions"
          :label="messages.text"
          data-test-id="roblox-text"
        />
      </AppFormField>
      <AppFormField v-if="counting || counts" :label="messages.pictures" :label-for="false">
        <SegmentedControl
          v-if="offersBackground"
          v-model="background"
          :options="backgroundOptions"
          :label="messages.pictures"
          data-test-id="roblox-background"
        />
        <div class="text-xs text-surface" role="status" data-test-id="roblox-counts">
          <p v-if="!backgroundLines">{{ messages.counting }}</p>
          <ul v-else-if="offersBackground" class="mt-1.5 space-y-1">
            <li
              v-for="{ mode, label, line } in backgroundLines"
              :key="mode"
              :class="mode !== background && 'text-muted'"
            >
              <span class="font-medium">{{ label }}:</span> {{ line }}
            </li>
          </ul>
          <p v-else-if="pictures">{{ messages.picturesToUpload(pictures) }}</p>
          <p v-else>{{ messages.noPictures }}</p>
        </div>
      </AppFormField>
      <AppFormField
        v-if="!doubling || doubling.helps"
        :label="messages.pictureSize"
        :label-for="false"
        :hint="doubling?.limited ? messages.doubleLimited : undefined"
      >
        <SegmentedControl
          v-model="size"
          :options="sizeOptions"
          :label="messages.pictureSize"
          data-test-id="roblox-size"
        />
      </AppFormField>
    </template>
  </template>
</template>
