<script setup lang="ts">
import { PopoverAnchor, PopoverClose, PopoverContent, PopoverPortal } from 'reka-ui'
import { ref, useTemplateRef, watch } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import StylePreview from '@/components/properties/shared-style/list/StylePreview.vue'
import StyleValues from '@/components/properties/shared-style/list/StyleValues.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import { useInlineSide } from '@/components/ui/direction/inline-side'
import AppInput from '@/components/ui/input/AppInput.vue'
import AppPopoverRoot from '@/components/ui/overlay/AppPopoverRoot.vue'
import { usePopoverUI } from '@/components/ui/overlay/popover'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'

/** A style's name, description and values, beside its row. */
const { styleNode, reference } = defineProps<{
  styleNode: SceneNode
  reference: HTMLElement | null
}>()
const open = defineModel<boolean>('open', { required: true })
const store = useEditorStore()
const messages = useMessages('panels/styles')
const variables = useMessages('variables/panel')
const common = useMessages('common')
const startSide = useInlineSide('start')
const ui = usePopoverUI({
  content: 'flex max-h-[min(80vh,40rem)] w-64 max-w-[calc(100vw-1rem)] flex-col',
  header: 'flex items-center gap-1.5 border-b border-border px-3 py-2',
  body: 'min-h-0 flex-1 overflow-y-auto'
})

const nameInput = useTemplateRef<{ focus: () => void }>('nameInput')
const name = ref('')
const description = ref('')
watch(
  () => [styleNode.source.id, styleNode.name, styleNode.symbolDescription] as const,
  ([, styleName, styleDescription]) => {
    name.value = styleName
    description.value = styleDescription
  },
  { immediate: true }
)

function commitName() {
  if (name.value.trim()) store.renameStyle(styleNode.source.id ?? '', name.value)
  // An empty name changes nothing, and one with blanks around "/" is kept without them.
  name.value = store.graph.getNode(styleNode.id)?.name ?? styleNode.name
}

function commitDescription() {
  store.setStyleDescription(styleNode.source.id ?? '', description.value.trim())
}

/** The name takes focus, not the Close button before it. */
function focusName(event: Event) {
  event.preventDefault()
  nameInput.value?.focus()
}
</script>

<template>
  <AppPopoverRoot v-model:open="open" overlay-kind="picker">
    <PopoverAnchor :reference="reference ?? undefined" />
    <PopoverPortal>
      <PopoverContent
        data-history="document"
        :key="styleNode.id"
        :side="startSide"
        align="start"
        :side-offset="8"
        :collision-padding="8"
        :aria-label="messages.editStyle"
        :class="ui.content"
        data-test-id="style-edit"
        @open-auto-focus="focusName"
        @focus-outside.prevent
      >
        <div :class="ui.header">
          <StylePreview :style-node="styleNode" />
          <h3 class="truncate text-xs font-semibold text-surface">{{ messages.editStyle }}</h3>
          <PopoverClose as-child>
            <AppButton :aria-label="common.close" class="ms-auto">
              <icon-lucide-x class="size-3.5" />
            </AppButton>
          </PopoverClose>
        </div>
        <div :class="ui.body">
          <div class="flex flex-col gap-3 border-b border-border p-3">
            <PanelFieldGroup :label="variables.name">
              <AppInput
                ref="nameInput"
                v-model="name"
                size="sm"
                tone="panel"
                :aria-label="messages.styleName"
                data-test-id="style-edit-name"
                @change="commitName"
              />
            </PanelFieldGroup>
            <PanelFieldGroup :label="variables.description">
              <AppInput
                v-model="description"
                size="sm"
                tone="panel"
                :aria-label="variables.description"
                data-test-id="style-edit-description"
                @change="commitDescription"
              />
            </PanelFieldGroup>
          </div>
          <StyleValues
            v-if="styleNode.sharedStyleType && styleNode.source.id"
            :style-id="styleNode.source.id"
            :node-id="styleNode.id"
            :type="styleNode.sharedStyleType"
          />
        </div>
      </PopoverContent>
    </PopoverPortal>
  </AppPopoverRoot>
</template>
