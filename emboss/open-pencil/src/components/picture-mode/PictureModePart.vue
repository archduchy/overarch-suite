<script setup lang="ts">
import { computed } from 'vue'

import type { PartName } from '@open-pencil/core/pixels'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { showPart } from '@/app/editor/picture-mode/mask'
import { maskOf, type PictureMode } from '@/app/editor/picture-mode/state'
import SegmentedControl from '@/components/ui/select/SegmentedControl.vue'

/** Says whether the picture or its mask is painted on. There only for a layer with a mask. */
const { mode } = defineProps<{ mode: PictureMode }>()
const store = useEditorStore()
const messages = useMessages('painting')
const options = computed<{ value: PartName; label: string }[]>(() => [
  { value: 'source', label: messages.value.partPicture },
  { value: 'mask', label: messages.value.partMask }
])
</script>

<template>
  <SegmentedControl
    v-if="mode.session && maskOf(mode)"
    :model-value="mode.session.part"
    :options="options"
    :label="messages.part"
    data-test-id="picture-part"
    @update:model-value="showPart(store, mode, $event)"
  />
</template>
