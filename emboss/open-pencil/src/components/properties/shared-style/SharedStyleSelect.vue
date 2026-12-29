<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef } from 'vue'

import type { SharedStyleKind } from '@open-pencil/scene-graph'
import { useMessages } from '@open-pencil/vue/i18n'
import { panelPickerReference, type PickerReference } from '@open-pencil/vue/primitives/ColorPicker'

import StylePreview from '@/components/properties/shared-style/list/StylePreview.vue'
import StyleCreatePopover from '@/components/properties/shared-style/StyleCreatePopover.vue'
import StyleCreateRow from '@/components/properties/shared-style/StyleCreateRow.vue'
import { useSharedStylePicker } from '@/components/properties/shared-style/useSharedStylePicker'
import IconButton from '@/components/ui/button/IconButton.vue'
import { useInlineSide } from '@/components/ui/direction/inline-side'
import AppPicker from '@/components/ui/select/AppPicker.vue'

/**
 * A section's style picker: the button in its header while the selection has no style, and a row
 * with the style's name and a detach button in its body once it has one. A section places both.
 */
const { kind, label, place } = defineProps<{
  kind: SharedStyleKind
  label: string
  place: 'header' | 'body'
}>()
defineOptions({ inheritAttrs: false })
const picker = useSharedStylePicker(kind)
const { current, selected, items, nodes, apply, detach, canCreate, create } = picker
/** The preview of a row, by its style's ID. */
const previewOf = (id: string) => nodes.value.get(id)
const panels = useMessages('panels')
const common = useMessages('common')
const messages = useMessages('panels/styles')
const anchor = useTemplateRef<HTMLElement>('anchor')
const creating = ref(false)
const open = ref(false)
const reference = shallowRef<PickerReference>()
const side = useInlineSide('start')
const shown = computed(() => picker.visible.value && picker.hasStyle.value === (place === 'body'))

function setOpen(next: boolean) {
  if (next) reference.value = panelPickerReference(anchor.value ?? undefined)
  open.value = next
}

/** The popover opens once the list has closed and returned focus. */
async function startCreating(close: () => void) {
  close()
  await nextTick()
  creating.value = true
}
</script>

<template>
  <div
    v-if="shown"
    ref="anchor"
    :class="place === 'body' ? 'mb-1.5 flex items-center gap-1' : 'flex'"
  >
    <AppPicker
      :open="open"
      :heading="label"
      :items="items"
      :selected="selected"
      :tooltip="place === 'body' ? current?.fullName : undefined"
      density="compact"
      :side="side"
      :reference="reference"
      :search-placeholder="panels.searchStyles"
      :empty-label="panels.noStylesFound"
      :close-label="common.close"
      @update:open="setOpen"
      @select="apply"
    >
      <template #trigger>
        <IconButton
          v-if="place === 'header'"
          :label="label"
          role="combobox"
          aria-haspopup="listbox"
          :data-property="`${kind}-style`"
        >
          <icon-lucide-layout-grid class="size-3.5" />
        </IconButton>
        <button
          v-else
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          :aria-label="label"
          :data-property="`${kind}-style`"
          class="flex h-6 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded bg-input px-1 text-start text-2xs text-surface hover:bg-hover"
        >
          <StylePreview v-if="current?.node" :style-node="current.node" />
          <span class="min-w-0 flex-1 truncate">{{ current?.name }}</span>
        </button>
      </template>
      <template #leading="{ item }">
        <template v-for="node in [previewOf(item.value)]" :key="item.value">
          <StylePreview v-if="node" :style-node="node" />
        </template>
      </template>
      <template v-if="canCreate" #footer="{ close }">
        <StyleCreateRow @click="startCreating(close)" />
      </template>
    </AppPicker>
    <IconButton
      v-if="place === 'body'"
      :label="messages.detachStyle"
      :data-test-id="`${kind}-style-detach`"
      @click="detach"
    >
      <icon-lucide-unlink class="size-3.5" />
    </IconButton>
    <StyleCreatePopover
      v-model:open="creating"
      :reference="anchor"
      :heading="messages.createStyle"
      @create="create"
    />
  </div>
</template>
