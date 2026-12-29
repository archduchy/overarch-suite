<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from 'vue'

import { usePathAdjustment } from '@open-pencil/vue/editor/commands'
import { useMessages } from '@open-pencil/vue/i18n'

import NumberField from '@/components/inputs/NumberField.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import SegmentedControl from '@/components/ui/select/SegmentedControl.vue'
import { useSurfaceUI } from '@/components/ui/surface'

/**
 * The amount of an Offset path or Simplify path, over the canvas so the paths it changes stay in
 * view. Done, Enter, or going on to something else keeps them; Cancel and Escape put them back.
 */
const { kind, amount, join, fits, setAmount, setJoin, done, cancel } = usePathAdjustment()
const commands = useMessages('commands')
const panels = useMessages('panels')
const common = useMessages('common')
const panel = useTemplateRef<HTMLElement>('panel')
const surface = useSurfaceUI({ padding: 'lg' })

const title = computed(() =>
  kind.value === 'simplify' ? commands.value.simplifyPath : commands.value.offsetPath
)
const joinOptions = computed(() => [
  { value: 'MITER', label: panels.value.strokeJoinMiter },
  { value: 'BEVEL', label: panels.value.strokeJoinBevel },
  { value: 'ROUND', label: panels.value.strokeJoinRound }
])

function chooseJoin(value: string) {
  if (value === 'MITER' || value === 'BEVEL' || value === 'ROUND') setJoin(value)
}

watch(kind, async (open) => {
  if (!open) return
  await nextTick()
  panel.value?.focus()
})
</script>

<template>
  <section
    v-if="kind"
    ref="panel"
    data-test-id="path-adjustment-panel"
    role="dialog"
    tabindex="-1"
    :aria-label="title"
    class="absolute inset-e-7 top-7 z-10 flex w-60 flex-col gap-3 outline-none"
    :class="surface.base"
    @keydown.escape.stop.prevent="cancel"
    @keydown.enter.self.stop.prevent="done"
  >
    <h2 class="text-xs font-medium text-surface">{{ title }}</h2>
    <NumberField
      :model-value="amount"
      :min="kind === 'simplify' ? 0 : undefined"
      :max="kind === 'simplify' ? 100 : undefined"
      :suffix="kind === 'simplify' ? '%' : undefined"
      :aria-label="kind === 'simplify' ? commands.simplifyPathAmount : commands.offsetPathAmount"
      :label="kind === 'simplify' ? commands.simplifyPathAmount : commands.offsetPathAmount"
      data-test-id="path-adjustment-amount"
      @update:model-value="setAmount"
    />
    <SegmentedControl
      v-if="kind === 'offset'"
      tooltips
      :model-value="join"
      :options="joinOptions"
      :label="panels.strokeJoin"
      data-test-id="path-adjustment-join"
      @update:model-value="chooseJoin"
    >
      <template #option="{ option }">
        <icon-lucide-stroke-line-join-miter v-if="option.value === 'MITER'" class="size-3.5" />
        <icon-lucide-stroke-line-join-bevel v-else-if="option.value === 'BEVEL'" class="size-3.5" />
        <icon-lucide-stroke-line-join-round v-else class="size-3.5" />
      </template>
    </SegmentedControl>
    <p v-if="!fits" class="text-2xs text-muted" role="status">{{ commands.offsetPathTooSmall }}</p>
    <div class="flex justify-end gap-2">
      <AppButton size="xs" @click="cancel">{{ common.cancel }}</AppButton>
      <AppButton size="xs" color="primary" variant="solid" @click="done">
        {{ common.done }}
      </AppButton>
    </div>
  </section>
</template>
