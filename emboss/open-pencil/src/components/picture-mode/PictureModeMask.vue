<script setup lang="ts">
import { PopoverClose } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed, ref, watch } from 'vue'

import type { MaskStart } from '@open-pencil/core/pixels'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { startCutout } from '@/app/editor/picture-mode/cutout'
import { addMask, endMask, invertMask, previewMask, setMask } from '@/app/editor/picture-mode/mask'
import { startRefine } from '@/app/editor/picture-mode/refine'
import { maskOf, type PictureMode } from '@/app/editor/picture-mode/state'
import AppButton from '@/components/ui/button/AppButton.vue'
import paintingTheme from '@/theme/painting'

import PictureModeMore from './PictureModeMore.vue'
import PictureModeNumber from './PictureModeNumber.vue'
import PictureModeSwitch from './PictureModeSwitch.vue'

/** The mask of the layer: how it hides, and what gives it one or takes it away. */
const { mode } = defineProps<{ mode: PictureMode }>()
const store = useEditorStore()
const messages = useMessages('painting')
const styles = tv(paintingTheme)()

const mask = computed(() => maskOf(mode))
const hasSelection = computed(() => mode.selectionVersion >= 0 && !!mode.session?.selection)

/** What the two numbers show while they are being changed. The mask gets them at the end. */
const density = ref(1)
const feather = ref(0)
watch(
  mask,
  (now) => {
    density.value = now?.density ?? 1
    feather.value = now?.feather ?? 0
  },
  { immediate: true }
)

const on = computed({
  get: () => mask.value?.on ?? false,
  set: (value) => void setMask(mode, { on: value })
})

function putBack() {
  density.value = mask.value?.density ?? 1
  feather.value = mask.value?.feather ?? 0
  previewMask(mode, null)
}

async function keep() {
  if (!(await setMask(mode, { density: density.value, feather: feather.value }))) putBack()
}

const starts = computed<{ from: MaskStart; label: string; disabled?: boolean }[]>(() => [
  { from: 'all', label: messages.value.maskAll },
  { from: 'nothing', label: messages.value.maskNothing },
  { from: 'selection', label: messages.value.maskSelection, disabled: !hasSelection.value }
])
</script>

<template>
  <PictureModeMore :label="messages.mask" data-test-id="picture-mask">
    <template #icon><icon-lucide-eclipse class="size-3.5" /></template>
    <p :class="styles.hint()">{{ mask ? messages.maskHint : messages.noMaskHint }}</p>
    <template v-if="mask">
      <PictureModeSwitch v-model="on" :label="messages.maskOn" data-test-id="picture-mask-on" />
      <PictureModeNumber
        v-model="density"
        share
        :label="messages.density"
        data-test-id="picture-mask-density"
        @update:model-value="previewMask(mode, { density })"
        @commit="keep"
        @cancel="putBack"
      />
      <PictureModeNumber
        v-model="feather"
        :max="250"
        :label="messages.feather"
        data-test-id="picture-mask-feather"
        @update:model-value="previewMask(mode, { feather })"
        @commit="keep"
        @cancel="putBack"
      />
      <AppButton
        size="xs"
        variant="soft"
        data-test-id="picture-mask-invert"
        @click="invertMask(mode)"
      >
        {{ messages.invertMask }}
      </AppButton>
      <PopoverClose as-child>
        <AppButton
          size="xs"
          variant="soft"
          data-test-id="picture-mask-edges"
          @click="startRefine(mode, 'mask')"
        >
          {{ messages.improveEdge }}
        </AppButton>
      </PopoverClose>
      <PopoverClose as-child>
        <AppButton
          size="xs"
          variant="soft"
          data-test-id="picture-mask-apply"
          @click="endMask(store, mode, 'apply')"
        >
          {{ messages.applyMask }}
        </AppButton>
      </PopoverClose>
      <PopoverClose as-child>
        <AppButton
          size="xs"
          variant="soft"
          data-test-id="picture-mask-remove"
          @click="endMask(store, mode, 'remove')"
        >
          {{ messages.removeMask }}
        </AppButton>
      </PopoverClose>
    </template>
    <template v-else>
      <PopoverClose v-for="{ from, label, disabled } in starts" :key="from" as-child>
        <AppButton
          size="xs"
          variant="soft"
          :disabled="disabled"
          :data-test-id="`picture-mask-from-${from}`"
          @click="addMask(store, mode, from)"
        >
          {{ label }}
        </AppButton>
      </PopoverClose>
    </template>
    <PopoverClose as-child>
      <AppButton
        size="xs"
        variant="soft"
        data-test-id="picture-mask-lines"
        @click="startCutout(store, mode)"
      >
        {{ messages.cutOutWithLines }}
      </AppButton>
    </PopoverClose>
  </PictureModeMore>
</template>
