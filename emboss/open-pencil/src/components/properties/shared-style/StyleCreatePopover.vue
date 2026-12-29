<script setup lang="ts">
import { PopoverAnchor, PopoverClose, PopoverContent, PopoverPortal } from 'reka-ui'
import { ref, useTemplateRef, watch } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import AppButton from '@/components/ui/button/AppButton.vue'
import { useInlineSide } from '@/components/ui/direction/inline-side'
import AppInput from '@/components/ui/input/AppInput.vue'
import AppPopoverRoot from '@/components/ui/overlay/AppPopoverRoot.vue'
import { usePopoverUI } from '@/components/ui/overlay/popover'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'

/** Names a new style, beside the element that asked for it. */
const { reference, heading } = defineProps<{ reference: HTMLElement | null; heading: string }>()
const emit = defineEmits<{ create: [name: string, description: string] }>()
const open = defineModel<boolean>('open', { required: true })

const messages = useMessages('panels/styles')
const variables = useMessages('variables/panel')
const panels = useMessages('panels')
const common = useMessages('common')
const startSide = useInlineSide('start')
const ui = usePopoverUI({
  content: 'w-60 max-w-[calc(100vw-1rem)]',
  header: 'flex items-center border-b border-border px-3 py-2',
  body: 'flex flex-col gap-3 p-3'
})
const nameInput = useTemplateRef<{ focus: () => void }>('nameInput')
const name = ref('')
const description = ref('')

watch(open, (isOpen) => {
  if (!isOpen) return
  name.value = ''
  description.value = ''
})

function submit() {
  if (!name.value.trim()) return
  open.value = false
  emit('create', name.value, description.value.trim())
}

/** The name takes focus, not the Close button before it. */
function focusName(event: Event) {
  event.preventDefault()
  nameInput.value?.focus()
}
</script>

<template>
  <AppPopoverRoot v-model:open="open">
    <PopoverAnchor :reference="reference ?? undefined" />
    <PopoverPortal>
      <PopoverContent
        :side="startSide"
        align="start"
        :side-offset="8"
        :aria-label="heading"
        :class="ui.content"
        data-test-id="style-create"
        @open-auto-focus="focusName"
        @focus-outside.prevent
      >
        <div :class="ui.header">
          <h3 class="truncate text-xs font-semibold text-surface">{{ heading }}</h3>
          <PopoverClose as-child>
            <AppButton :aria-label="common.close" class="ms-auto">
              <icon-lucide-x class="size-3.5" />
            </AppButton>
          </PopoverClose>
        </div>
        <form :class="ui.body" @submit.prevent="submit">
          <PanelFieldGroup :label="variables.name">
            <AppInput
              ref="nameInput"
              v-model="name"
              size="sm"
              tone="panel"
              :aria-label="messages.styleName"
              :placeholder="messages.newStyleName"
              data-test-id="style-create-name"
            />
          </PanelFieldGroup>
          <p class="text-2xs text-muted">{{ messages.styleFolderHint }}</p>
          <PanelFieldGroup :label="variables.description">
            <AppInput
              v-model="description"
              size="sm"
              tone="panel"
              :aria-label="variables.description"
              data-test-id="style-create-description"
            />
          </PanelFieldGroup>
          <AppButton
            type="submit"
            size="xs"
            color="primary"
            variant="solid"
            class="self-end"
            :disabled="!name.trim()"
            data-test-id="style-create-submit"
          >
            {{ panels.create }}
          </AppButton>
        </form>
      </PopoverContent>
    </PopoverPortal>
  </AppPopoverRoot>
</template>
