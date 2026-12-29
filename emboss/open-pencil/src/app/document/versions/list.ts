import { sumBy } from 'es-toolkit'
import { computed, effectScope, ref, shallowRef, watch } from 'vue'

import type { EditorStore } from '@/app/editor/session'
import { getTabForStore } from '@/app/tabs'

import { onVersionsChanged } from './changes'
import { dropVersionHistory, historyDocument, isVersionHistoryOpen } from './history'
import { versionDocumentId } from './identity'
import { isAutomatic } from './retention'
import { getVersionStore } from './store'
import type { DocumentVersion } from './types'

export type VersionList = ReturnType<typeof createVersionList>

/**
 * Each open history's list. Choosing a version remounts the workspace, and the list keeps its
 * filter, its scroll position and what is open over it across that.
 */
const lists = new Map<EditorStore, VersionList>()

function createVersionList(document: EditorStore) {
  const versions = shallowRef<DocumentVersion[]>([])
  const loading = ref(true)
  const failed = ref(false)
  const showAutomatic = ref(true)
  const scrollTop = ref(0)
  const openMenu = ref<string | null>(null)
  const deleting = shallowRef<DocumentVersion | null>(null)
  let generation = 0

  async function load(): Promise<void> {
    const current = ++generation
    loading.value = true
    try {
      const rows = await getVersionStore().list(await versionDocumentId(document))
      if (current !== generation) return
      versions.value = rows
      failed.value = false
    } catch (error) {
      if (current !== generation) return
      failed.value = true
      console.warn('[Versions] Loading the version history failed:', error)
    } finally {
      if (current === generation) loading.value = false
    }
  }

  void load()

  return {
    document,
    versions: computed(() =>
      showAutomatic.value ? versions.value : versions.value.filter((entry) => !isAutomatic(entry))
    ),
    /** What the document's versions take on this computer, in bytes. */
    size: computed(() => sumBy(versions.value, (version) => version.size)),
    loading,
    failed,
    showAutomatic,
    scrollTop,
    /** The version whose menu is open, or `filter`. */
    openMenu,
    /** The version Delete asks about. */
    deleting,
    load
  }
}

/** The list of the history `store` shows, which lasts until that history closes. */
export function useVersionList(store: EditorStore): VersionList {
  const document = historyDocument(store)
  const existing = lists.get(document)
  if (existing) return existing
  const scope = effectScope(true)
  const list = scope.run(() => createVersionList(document)) ?? createVersionList(document)
  lists.set(document, list)
  const stopListening = onVersionsChanged(() => void list.load())
  const end = () => {
    lists.delete(document)
    stopListening()
    scope.stop()
  }
  scope.run(() => {
    watch(
      () => isVersionHistoryOpen(document),
      (open) => {
        if (!open) end()
      },
      { flush: 'sync' }
    )
    // A tab can close with its history open, which nothing would end otherwise.
    watch(
      () => getTabForStore(document) === undefined,
      (closed) => {
        if (closed) dropVersionHistory(document)
      }
    )
  })
  return list
}
