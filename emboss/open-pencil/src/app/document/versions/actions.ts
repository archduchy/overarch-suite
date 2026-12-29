import type { SceneGraph } from '@open-pencil/scene-graph'

import { cameFromOthers, markFromOthers, mayKeepCopies } from '@/app/collab/hosting/boards'
import { hostedBoard, whileBoardClosed } from '@/app/collab/hosting/host'
import { loadUnopenedPages } from '@/app/collab/hosting/host/pages'
import { roomForStore } from '@/app/collab/rooms'
import { applyImportedDocument } from '@/app/document/io/imported-document'
import type { EditorStore } from '@/app/editor/session'
import { createTab, getTabForStore, readFigBytes } from '@/app/tabs'

import { announceVersionsChanged } from './changes'
import { closeVersionHistory, historyDocument, readVersion, versionHistoryOf } from './history'
import { markDocumentCopy } from './identity'
import { placeOf, showSamePlace } from './place'
import { captureDocument, keepDocumentVersion, whileRestoring } from './session'
import { getVersionStore } from './store'
import type { DocumentVersion } from './types'

export type VersionInfo = Pick<DocumentVersion, 'description'> & { name: string }

/** How often a restore keeps the document again because it changed while it was being kept. */
const RESTORE_CAPTURES = 3

/** A board's host may let nobody keep what is on it, which a version and a copy both do. */
function assertMayKeep(document: EditorStore): void {
  if (!mayKeepCopies(document))
    throw new Error('This board’s host lets nobody keep a copy of it, nor a version')
}

/** Names the document as it is now. */
export async function saveVersion(store: EditorStore, info: VersionInfo): Promise<DocumentVersion> {
  const document = historyDocument(store)
  assertMayKeep(document)
  return keepDocumentVersion(document, await captureDocument(document), 'edited', info)
}

/** Names or renames a version; an automatic one that gets a name is never pruned again. */
export async function editVersion(version: DocumentVersion, info: VersionInfo): Promise<void> {
  if (!(await getVersionStore().edit(version.id, info))) {
    throw new Error('This version is no longer on this computer')
  }
  announceVersionsChanged()
}

export async function deleteVersion(version: DocumentVersion): Promise<void> {
  await getVersionStore().prune(() => [version.id])
  announceVersionsChanged()
}

/**
 * Whether a version can become the document: not in a document opened for viewing, nor in someone
 * else's board, whose other copies would keep what they have. A board hosted here gives everyone
 * on it the version.
 */
export function canRestoreVersions(store: EditorStore): boolean {
  const document = historyDocument(store)
  const readOnly =
    versionHistoryOf(document)?.wasReadOnly ?? document.state.hostRestrictions.readOnly
  const shared = roomForStore(document) !== undefined && !hostedBoard(document)
  return !readOnly && !document.state.roomKeepsEdits && !shared
}

/** Keeps the document as it is now, again if it is edited meanwhile, so no edit is left out. */
async function keepBeforeRestore(document: EditorStore): Promise<void> {
  for (let attempt = 0; attempt < RESTORE_CAPTURES; attempt++) {
    const edited = document.editedHereAt()
    await keepDocumentVersion(document, await captureDocument(document), 'restore')
    if (document.editedHereAt() === edited) return
  }
  throw new Error('The document kept changing while it was being restored')
}

/**
 * Makes a version the document again, as Figma's Restore this version. The version is read whole
 * and the document as it is now kept as a version of its own before anything changes, so a
 * restore that fails changes nothing and one that succeeds can be undone from the history. The
 * restored document counts as edited: its file changes only when it is next saved. `check` throws
 * to call it off, asked last, when nothing has changed yet.
 */
export async function restoreVersion(
  store: EditorStore,
  version: DocumentVersion,
  check?: () => void
): Promise<void> {
  const document = historyDocument(store)
  if (!canRestoreVersions(document)) throw new Error('This document cannot be restored here')
  const restored = await readVersion(version)
  try {
    // Loaded before the board closes for the change, so it is closed no longer than it takes.
    if (hostedBoard(document)) await loadUnopenedPages(restored)
    await keepBeforeRestore(document)
    if (!getTabForStore(document)) throw new Error('The document was closed')
    if (!canRestoreVersions(document)) throw new Error('This document cannot be restored here')
    check?.()
  } catch (error) {
    document.releaseGraphResources(restored)
    throw error
  }
  const place = placeOf(document)
  closeVersionHistory(document)
  await whileBoardClosed(document, () =>
    whileRestoring(document, () =>
      applyImportedDocument(document, restored, undefined, { prepare: false })
    )
  )
  document.markDocumentChanged()
  // The document is restored by now, whatever becomes of the page switch, which reports itself.
  void showSamePlace(document, place).catch(() => undefined)
}

/** Opens a document as a new, unsaved copy beside the ones that are open. */
function openDocumentCopy(graph: SceneGraph, name: string): EditorStore {
  const { store } = createTab(undefined, graph)
  markDocumentCopy(store)
  store.state.documentName = name
  store.markDocumentChanged()
  // The copy is open by now; a page switch that fails reports itself.
  void store.canvasReady
    .then(() => store.switchPage(store.state.currentPageId))
    .then(() => store.fitCurrentPageToViewport())
    .catch(() => undefined)
  return store
}

/** Opens a copy of a version of `store`'s document as a new, unsaved document beside it. */
export async function duplicateVersion(
  store: EditorStore,
  version: DocumentVersion,
  name: string
): Promise<void> {
  const document = historyDocument(store)
  assertMayKeep(document)
  const copied = await readVersion(version)
  const copy = openDocumentCopy(copied, name)
  // What a board's host put in it is as unchecked in the copy.
  if (cameFromOthers(document)) markFromOthers(copy)
}

/** Opens what `captureDocument` gave as a new, unsaved document. */
export async function openCapturedDocument(bytes: Uint8Array, name: string): Promise<EditorStore> {
  return openDocumentCopy(await readFigBytes(bytes, name), name)
}
