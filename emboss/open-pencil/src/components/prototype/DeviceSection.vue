<script setup lang="ts">
import { computed } from 'vue'

import {
  DEVICE_GROUPS,
  deviceName,
  devicePreset,
  deviceTurns,
  type DeviceGroupId
} from '@open-pencil/core/prototype'
import type { Size } from '@open-pencil/scene-graph/primitives'
import {
  MAX_DEVICE_SIDE,
  pageFlows,
  pageScreens,
  type PrototypeDevice
} from '@open-pencil/scene-graph/prototype'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import NumberField from '@/components/inputs/NumberField.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import SegmentedControl from '@/components/ui/select/SegmentedControl.vue'

import BackgroundField from './BackgroundField.vue'

/** The device the page's prototypes play on, which way up it is held, and the colour around it. */
const store = useEditorStore()
const messages = useMessages('prototype')

const NONE = 'none'
const PRESENTATION = 'presentation'
const CUSTOM = 'custom'
/** A custom size on a page without a screen to take it from. */
const USUAL_SIZE: Size = { width: 390, height: 844 }

const device = useSceneComputed(
  () => store.graph.getNode(store.state.currentPageId)?.prototypeDevice ?? null
)

const groupLabels = computed<Record<DeviceGroupId, string>>(() => ({
  iphone: messages.value.devicePhones,
  android: messages.value.deviceAndroid,
  tablet: messages.value.deviceTablets,
  computer: messages.value.deviceComputers,
  watch: messages.value.deviceWatches,
  older: messages.value.deviceOlder
}))
const groups = computed(() => [
  {
    options: [
      { value: NONE, label: messages.value.deviceNone },
      { value: PRESENTATION, label: messages.value.devicePresentation },
      { value: CUSTOM, label: messages.value.deviceCustom }
    ]
  },
  ...DEVICE_GROUPS.map(({ id, presets }) => ({
    label: groupLabels.value[id],
    options: presets.map((preset) => ({ value: preset.id, label: preset.name }))
  }))
])

/** The size a custom device starts with: the last one's, or the first screen's to play. */
function startingSize(): Size {
  const pageId = store.state.currentPageId
  const screen = pageFlows(store.graph, pageId).at(0) ?? pageScreens(store.graph, pageId).at(0)
  const { width, height } = device.value?.size ?? screen ?? USUAL_SIZE
  const side = (value: number) => Math.min(MAX_DEVICE_SIDE, Math.max(1, Math.round(value)))
  return { width: side(width), height: side(height) }
}
function chosen(value: string): PrototypeDevice | null {
  if (value === PRESENTATION) return { type: 'PRESENTATION', rotation: 'NONE' }
  const rotation = device.value?.rotation ?? 'NONE'
  if (value === CUSTOM) return { type: 'CUSTOM', size: startingSize(), rotation }
  const preset = devicePreset(value)
  if (!preset) return null
  const { id, width, height } = preset
  const next: PrototypeDevice = {
    type: 'PRESET',
    size: { width, height },
    presetIdentifier: id,
    rotation
  }
  return deviceTurns(next) ? next : { ...next, rotation: 'NONE' }
}
const choice = computed({
  get: () => {
    if (!device.value) return NONE
    if (device.value.type === 'PRESENTATION') return PRESENTATION
    return device.value.type === 'CUSTOM' ? CUSTOM : (device.value.presetIdentifier ?? '')
  },
  set: (value) => store.setPrototypeDevice(chosen(value))
})
/** A device from Figma this app does not list goes by the name its file has. */
const unlisted = computed(() => (device.value ? deviceName(device.value) : ''))

function resize(change: Partial<Size>) {
  if (!device.value) return
  store.setPrototypeDevice({ ...device.value, size: { ...startingSize(), ...change } })
}

const turns = computed(
  () => !!device.value && (deviceTurns(device.value) || device.value.rotation !== 'NONE')
)
/** Whether the device is wider than tall before it is turned, as some tablets are. */
const wide = computed(() => {
  const size = device.value?.size ?? devicePreset(device.value?.presetIdentifier)
  return !!size && size.width > size.height
})
const orientations = computed(() => [
  { value: 'portrait' as const, label: messages.value.portrait },
  { value: 'landscape' as const, label: messages.value.landscape }
])
const orientation = computed({
  get: () =>
    (device.value?.rotation === 'CCW_90') === wide.value
      ? ('portrait' as const)
      : ('landscape' as const),
  set: (next) => {
    if (!device.value) return
    const turned = (next === 'landscape') !== wide.value
    store.setPrototypeDevice({ ...device.value, rotation: turned ? 'CCW_90' : 'NONE' })
  }
})
</script>

<template>
  <PanelSection section="device" :label="messages.device" data-test-id="prototype-device">
    <div class="flex flex-col gap-2">
      <AppSelect
        v-model="choice"
        :label="messages.device"
        :groups="groups"
        :placeholder="unlisted"
        data-property="prototype-device"
      />
      <div v-if="device?.type === 'CUSTOM' && device.size" class="grid grid-cols-2 gap-1.5">
        <NumberField
          icon="W"
          :model-value="device.size.width"
          :min="1"
          :max="MAX_DEVICE_SIDE"
          :aria-label="messages.deviceWidth"
          data-property="device-width"
          @commit="resize({ width: $event })"
        />
        <NumberField
          icon="H"
          :model-value="device.size.height"
          :min="1"
          :max="MAX_DEVICE_SIDE"
          :aria-label="messages.deviceHeight"
          data-property="device-height"
          @commit="resize({ height: $event })"
        />
      </div>
      <PanelFieldGroup v-if="turns" :label="messages.orientation">
        <SegmentedControl
          v-model="orientation"
          :label="messages.orientation"
          :options="orientations"
          data-property="device-orientation"
        />
      </PanelFieldGroup>
      <BackgroundField />
    </div>
  </PanelSection>
</template>
