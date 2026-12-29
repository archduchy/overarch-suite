import { ref, shallowRef } from 'vue'

import { createEditorStore, type EditorStore } from '@/app/editor/session'
import { readFigBytes } from '@/app/tabs'

import { placeOf, showSamePlace } from './place'
import { getVersionStore } from './store'
import type { DocumentVersion } from './types'

/** An earlier version shown in place of the document, in an editor of its own. */
export type VersionPreview = {
  version: DocumentVersion
  store: EditorStore
  /** Unique to this editor: a version opened again gets another one, and another key. */
  key: string
}

/**
 * A tab's open version history. The document is read-only while it is open, as in Figma; a
 * previewed version gets its own read-only editor, so the document carries on beneath.
 */
export type VersionHistory = {
  store: EditorStore
  /** Whether the document was read-only before, to put back on closing. */
  wasReadOnly: boolean
  preview: VersionPreview | null
  /** The version being opened for preview. */
  opening: string | null
  /** Whether the last preview could not be opened. */
  failed: boolean
}

const histories = shallowRef<ReadonlyMap<EditorStore, VersionHistory>>(new Map())

/** The version info dialog: naming the document as it is now, or editing a version's info. */
export type VersionDialog = { store: EditorStore; version: DocumentVersion | null }
export const versionDialog = shallowRef<VersionDialog | null>(null)
/** What the version info dialog's fields hold; each opening fills them from its version. */
export const versionDraft = ref({ name: '', description: '' })

/** Each tab's preview being read, keyed by its document. */
const previewLoads = new Map<EditorStore, AbortController>()
let previewCount = 0

function update(store: EditorStore, next: VersionHistory | null) {
  const map = new Map(histories.value)
  if (next) map.set(store, next)
  else map.delete(store)
  histories.value = map
}

/** The open history that `store` is the document or the previewed version of. */
export function versionHistoryOf(store: EditorStore): VersionHistory | undefined {
  const own = histories.value.get(store)
  if (own) return own
  for (const history of histories.value.values()) {
    if (history.preview?.store === store) return history
  }
  return undefined
}

/** The document whose history `store` shows, or `store` itself with none open. */
export function historyDocument(store: EditorStore): EditorStore {
  return versionHistoryOf(store)?.store ?? store
}

export function isVersionHistoryOpen(store: EditorStore): boolean {
  return versionHistoryOf(store) !== undefined
}

/** Opens the version info dialog, as Save to version history or a version's Edit version info. */
export function openVersionDialog(
  store: EditorStore,
  version: DocumentVersion | null = null
): void {
  versionDraft.value = { name: version?.name ?? '', description: version?.description ?? '' }
  versionDialog.value = { store: historyDocument(store), version }
}

/**
 * A key that changes whenever the tab of `store` shows another editor: a version's, even the same
 * version's opened again, or the document's own.
 */
export function versionPreviewKey(store: EditorStore): string {
  return histories.value.get(store)?.preview?.key ?? ''
}

/** What the tab of `store` shows: the previewed version while there is one, else the document. */
export function shownEditorStore(store: EditorStore): EditorStore {
  return histories.value.get(store)?.preview?.store ?? store
}

function disposePreview(preview: EditorStore) {
  preview.preparationController.dispose()
  preview.dispose()
}

function endPreview(history: VersionHistory) {
  previewLoads.get(history.store)?.abort()
  previewLoads.delete(history.store)
  if (history.preview) disposePreview(history.preview.store)
}

/** Opens the version history, bringing hidden panels back to show it, also when it is open. */
export function openVersionHistory(store: EditorStore): void {
  shownEditorStore(historyDocument(store)).state.showUI = true
  if (isVersionHistoryOpen(store)) return
  update(store, {
    store,
    wasReadOnly: store.state.hostRestrictions.readOnly,
    preview: null,
    opening: null,
    failed: false
  })
  store.setReadOnly(true)
}

export function closeVersionHistory(store: EditorStore): void {
  const history = versionHistoryOf(store)
  if (!history) return
  update(history.store, null)
  endPreview(history)
  history.store.setReadOnly(history.wasReadOnly)
}

/** The tab closed with its history open: its document is disposed, so only the preview is left. */
export function dropVersionHistory(store: EditorStore): void {
  const history = histories.value.get(store)
  if (!history) return
  update(store, null)
  endPreview(history)
}

/** Back to the document as it is now, keeping the history open. */
export function showCurrentVersion(store: EditorStore): void {
  const history = versionHistoryOf(store)
  if (!history) return
  update(history.store, { ...history, preview: null, opening: null, failed: false })
  endPreview(history)
}

/** A version's document, read whole before anything uses it; throws when it is gone or broken. */
export async function readVersion(version: DocumentVersion, signal?: AbortSignal) {
  const bytes = await getVersionStore().read(version.id)
  signal?.throwIfAborted()
  if (!bytes) throw new Error('This version is no longer on this computer')
  return readFigBytes(bytes, version.documentName, signal)
}

/**
 * Shows an earlier version where the document was, on the same page and at the same view where
 * the version has that page. Choosing the version already on show keeps it as it is, in place of
 * any other one still opening.
 */
export async function previewVersion(store: EditorStore, version: DocumentVersion): Promise<void> {
  const history = versionHistoryOf(store)
  if (!history) return
  const document = history.store
  if (history.opening === version.id) return
  previewLoads.get(document)?.abort()
  if (history.preview?.version.id === version.id) {
    update(document, { ...history, opening: null, failed: false })
    return
  }
  const load = new AbortController()
  previewLoads.set(document, load)
  update(document, { ...history, opening: version.id, failed: false })
  let preview: EditorStore
  try {
    preview = createEditorStore(await readVersion(version, load.signal))
  } catch (error) {
    if (load.signal.aborted) return
    const current = versionHistoryOf(document)
    if (current) update(document, { ...current, opening: null, failed: true })
    console.warn('[Versions] Opening a version failed:', error)
    return
  }
  const current = versionHistoryOf(document)
  if (load.signal.aborted || !current) {
    disposePreview(preview)
    return
  }
  preview.state.documentName = document.state.documentName
  preview.setReadOnly(true)
  previewLoads.delete(document)
  const key = `${version.id}:${++previewCount}`
  update(document, { ...current, preview: { version, store: preview, key }, opening: null })
  endPreview(current)
  // The version still shows where the document's page is missing or does not open.
  void showSamePlace(preview, placeOf(document)).catch(() => undefined)
}
