<script setup lang="ts">
import { computed, useId, watch } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { namesNotIn, withNames, type MadeScreen } from '@/app/document/export/roblox/save'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppTextarea from '@/components/ui/input/AppTextarea.vue'
import { formField } from '@/components/ui/input/form-field'

/** Takes the numbers Roblox gave the pictures, as pasted or typed lines, and shows what fits. */
const { made, saved, downloaded, passing } = defineProps<{
  made: MadeScreen
  saved: boolean
  /** Whether the file went to the browser's downloads. */
  downloaded: boolean
  /** Whether what was typed cannot be kept on this computer. */
  passing: boolean
}>()
/** The lines, which start with the pictures' names, so only the numbers are left to paste. */
const pasted = defineModel<string>('pasted', { required: true })
const emit = defineEmits<{ 'update:ids': [ids: ReadonlyMap<string, string>] }>()

const messages = useMessages('roblox')
const id = useId()
const field = formField()
const names = computed(() => made.screen.pictures.map(({ name }) => name))
const reading = computed(() => made.roblox.readPictureIds(pasted.value, names.value))
/** Pictures whose line the person took out. */
const unnamed = computed(() => namesNotIn(pasted.value, names.value, made.roblox.readPictureIds))
const steps = computed(() => [
  messages.value.stepImport,
  messages.value.stepCopy,
  messages.value.stepPaste
])

watch(reading, ({ ids }) => emit('update:ids', ids), { immediate: true })

const FEWEST_ROWS = 4
/** A row for every line, so that only the dialog scrolls and not the list inside it as well. */
const rows = computed(() => Math.max(FEWEST_ROWS, pasted.value.split('\n').length + 1))

function writeNames() {
  pasted.value = withNames(pasted.value, unnamed.value)
}
</script>

<template>
  <p class="text-xs font-medium text-surface" data-test-id="roblox-fill-count">
    {{ messages.fillCount(names.length) }}
  </p>
  <ol class="list-decimal space-y-1 ps-5 text-xs text-surface">
    <li v-for="line in steps" :key="line">{{ line }}</li>
  </ol>
  <!-- Above the list, which may be longer than the dialog shows. -->
  <p class="text-xs text-muted" data-test-id="roblox-script-note">{{ messages.fillScript }}</p>
  <div :class="field.root()">
    <label :for="id" :class="field.label()">{{ messages.pasted }}</label>
    <div :id="`${id}-hint`" class="space-y-1 text-xs text-muted">
      <p>{{ messages.pastedHint }}</p>
      <p data-test-id="roblox-example">{{ messages.pastedExample({ name: names[0] }) }}</p>
    </div>
    <div class="flex min-h-7 flex-wrap items-center justify-between gap-2">
      <p class="text-xs font-medium text-surface" role="status" data-test-id="roblox-filled">
        {{ messages.filled({ filled: reading.ids.size, total: names.length }) }}
      </p>
      <AppButton v-if="unnamed.length > 0" data-test-id="roblox-write-names" @click="writeNames">
        {{ messages.writeNames }}
      </AppButton>
    </div>
    <AppTextarea
      :id="id"
      v-model="pasted"
      :rows="rows"
      wrap="off"
      :aria-describedby="`${id}-hint`"
      spellcheck="false"
      data-test-id="roblox-pasted"
    />
    <p v-if="passing" class="text-xs text-surface" role="status" data-test-id="roblox-passing">
      {{ messages.numbersPassing }}
    </p>
  </div>
  <p
    v-if="reading.ids.size > 0 && reading.missing.length > 0"
    class="text-xs wrap-anywhere text-muted"
    data-test-id="roblox-missing"
  >
    {{ messages.missing({ names: reading.missing.join(', ') }) }}
  </p>
  <div v-if="reading.unmatched.length > 0" class="text-xs" data-test-id="roblox-unmatched">
    <p class="text-surface">{{ messages.unmatched }}</p>
    <ul class="mt-1 list-disc ps-5 wrap-anywhere text-muted">
      <li v-for="(line, index) in reading.unmatched" :key="index">{{ line }}</li>
    </ul>
    <p class="mt-1 text-muted">{{ messages.unmatchedHint }}</p>
  </div>
  <div v-if="saved" class="space-y-1 text-xs text-surface" role="status">
    <p>{{ messages.savedFilled }}</p>
    <p v-if="downloaded">{{ messages.savedDownloads }}</p>
  </div>
</template>
