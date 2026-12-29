<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { editVersion, saveVersion } from '@/app/document/versions/actions'
import { versionDialog, versionDraft, type VersionDialog } from '@/app/document/versions/history'
import { VersionStorageFullError } from '@/app/document/versions/keep'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppDialogCancel from '@/components/ui/dialog/AppDialogCancel.vue'
import AppFormDialog from '@/components/ui/dialog/AppFormDialog.vue'
import AppFormField from '@/components/ui/input/AppFormField.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import AppTextarea from '@/components/ui/input/AppTextarea.vue'
import { useHeldContent } from '@/components/ui/overlay/held'

const TITLE_MAX_LENGTH = 120
const DESCRIPTION_MAX_LENGTH = 1000

/**
 * Figma's Add to version history: a title and what changed, for the document as it is now, or
 * as Edit version info for a version already in the history.
 */
const t = useMessages('panels/versions')
const common = useMessages('common')
const busy = ref(false)
/** The opening whose save failed, and why; a new opening is another object, so it has no alert. */
const failure = shallowRef<{ dialog: VersionDialog; message: string } | null>(null)

const open = computed({
  get: () => versionDialog.value !== null,
  set: (value) => {
    if (!value) versionDialog.value = null
  }
})
const shown = useHeldContent(versionDialog)
const heading = computed(() => {
  const version = shown.value?.version
  if (!version) return t.value.addToVersionHistory
  return version.name === null ? t.value.nameVersion : t.value.editVersionInfo
})
const trimmed = computed(() => versionDraft.value.name.trim())

async function submit() {
  const dialog = versionDialog.value
  if (!dialog || !trimmed.value || busy.value) return
  busy.value = true
  failure.value = null
  const info = { name: trimmed.value, description: versionDraft.value.description.trim() }
  try {
    if (dialog.version) await editVersion(dialog.version, info)
    else await saveVersion(dialog.store, info)
    if (versionDialog.value === dialog) versionDialog.value = null
  } catch (error) {
    console.warn('[Versions] Saving to the version history failed:', error)
    const full = error instanceof VersionStorageFullError
    failure.value = {
      dialog,
      message: full ? t.value.versionStorageFull : t.value.versionSaveFailed
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppFormDialog
    v-model:open="open"
    :heading="heading"
    :error="failure && failure.dialog === shown ? failure.message : null"
    @submit="submit"
  >
    <AppFormField :label="t.versionTitle" label-hidden>
      <template #default="{ id }">
        <AppInput
          :id="id"
          v-model="versionDraft.name"
          autofocus
          :maxlength="TITLE_MAX_LENGTH"
          :disabled="busy"
          :placeholder="t.versionTitle"
        />
      </template>
    </AppFormField>
    <AppFormField :label="t.versionDescription" label-hidden>
      <template #default="{ id }">
        <AppTextarea
          :id="id"
          v-model="versionDraft.description"
          :maxlength="DESCRIPTION_MAX_LENGTH"
          :disabled="busy"
          :placeholder="t.versionDescription"
        />
      </template>
    </AppFormField>
    <template #footer>
      <AppDialogCancel />
      <AppButton type="submit" color="primary" variant="solid" :loading="busy" :disabled="!trimmed">
        {{ common.save }}
      </AppButton>
    </template>
  </AppFormDialog>
</template>
