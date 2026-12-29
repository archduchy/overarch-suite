<script setup lang="ts">
import { useWindowFocus, watchImmediate } from '@vueuse/core'
import { compact } from 'es-toolkit/array'
import { tv } from 'tailwind-variants'

import { useMessages } from '@open-pencil/vue/i18n'

import { useDateFormat } from '@/app/i18n/date'
import { useNotificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'
import { formatStorageBytes } from '@/app/storage/format-bytes'
import { allTabs } from '@/app/tabs'
import {
  discardRecoverable,
  refreshRecoverableSnapshots,
  restoreRecoverable,
  useRecoverableWorkspace,
  type RecoverableSnapshot
} from '@/app/tabs/recovery'
import DocumentEntry from '@/components/home/document/DocumentEntry.vue'
import homePageTheme from '@/theme/home/page'

/** Recovery copies of documents closed without saving, until each is restored or discarded. */
const { view, snapshots } = defineProps<{
  view: 'grid' | 'list'
  /** The copies to list, filtered by Home's search. */
  snapshots: readonly RecoverableSnapshot[]
}>()
const page = tv(homePageTheme)()
const recovery = useMessages('recovery')
const files = useMessages('files')
const notifications = useNotificationMessages()
const dates = useDateFormat()
const focused = useWindowFocus()
const workspace = useRecoverableWorkspace()
const previewURL = workspace.previewURL
const vWorkspacePreview = workspace.previewDirective

function refresh(): void {
  void refreshRecoverableSnapshots().catch((error: unknown) => {
    console.warn('[Recovery] Failed to list snapshots:', error)
  })
}

// A closed tab or another window that went away can leave a copy behind.
watchImmediate([() => allTabs.value.length, focused], refresh)

/**
 * When and how big; a crash's copy says so first, as the start no longer asks about it, and so
 * does one of a board that was hosted, whose guests wait for a new link.
 */
function metadata(snapshot: RecoverableSnapshot): string {
  const details = `${dates.listed(snapshot.updatedAt)} · ${formatStorageBytes(snapshot.byteLength)}`
  const notes = [
    snapshot.crashed && recovery.value.crashNote,
    snapshot.hosted && recovery.value.hostedNote
  ]
  return compact([...notes, details]).join(' · ')
}

function menu(snapshot: RecoverableSnapshot) {
  return {
    actions: files.value.documentActions({ name: snapshot.documentName }),
    delete: recovery.value.discard
  }
}

async function restore(snapshot: RecoverableSnapshot): Promise<void> {
  try {
    await restoreRecoverable(snapshot.id)
    if (snapshot.hosted) toast.info(recovery.value.hostedRestored, undefined, { lasting: true })
  } catch (error) {
    // The copy is listed again, or another window has it.
    refresh()
    toast.error(
      notifications.value.operationFailed({
        error: error instanceof Error ? error.message : recovery.value.restoreFailed
      })
    )
  }
}

async function discard(snapshot: RecoverableSnapshot): Promise<void> {
  try {
    await discardRecoverable(snapshot.id)
  } catch (error) {
    // The copy is listed again, or another window has it.
    refresh()
    toast.error(
      notifications.value.operationFailed({
        error: error instanceof Error ? error.message : recovery.value.discardFailed
      })
    )
  }
}
</script>

<template>
  <section v-if="snapshots.length" class="mb-8" data-test-id="home-recovery">
    <div class="mb-2.5 min-w-0">
      <h2 :class="page.label()">{{ recovery.sectionTitle }}</h2>
      <p :class="page.lead()">{{ recovery.sectionDescription }}</p>
    </div>
    <div :class="view === 'grid' ? page.grid() : page.list()">
      <DocumentEntry
        v-for="snapshot in snapshots"
        :key="snapshot.id"
        v-workspace-preview="snapshot.id"
        :view="view"
        :name="snapshot.documentName"
        :metadata="metadata(snapshot)"
        :previewURL="previewURL(snapshot.id)"
        :menu="menu(snapshot)"
        @open="restore(snapshot)"
        @delete="discard(snapshot)"
      />
    </div>
  </section>
</template>
