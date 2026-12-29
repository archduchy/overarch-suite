import { acquireDocumentEdit } from '@/app/automation/execution/lock'
import { whenPersonIsDone } from '@/app/automation/open-editor/busy'
import { changeForReply } from '@/app/automation/open-editor/reply'
import { boardStanding } from '@/app/collab/hosting/boards'
import { isStartingToHost } from '@/app/collab/hosting/host'
import {
  canRestoreVersions,
  duplicateVersion,
  editVersion,
  restoreVersion,
  saveVersion
} from '@/app/document/versions/actions'
import { versionDocumentId } from '@/app/document/versions/identity'
import { getVersionStore } from '@/app/document/versions/store'
import type { DocumentVersion } from '@/app/document/versions/types'
import type { EditorStore } from '@/app/editor/active-store'

import { needed, type AppToolHandler, type ReplyCall } from './types'

function summary({ id, name, description, createdAt, reason }: DocumentVersion) {
  return { version: id, name, ...(description && { description }), made_at: createdAt, reason }
}

/** This document's versions only: an ID of another document's is not found here. */
async function versionsOf(store: EditorStore): Promise<DocumentVersion[]> {
  return getVersionStore().list(await versionDocumentId(store))
}

async function versionOf(store: EditorStore, id: string): Promise<DocumentVersion> {
  const version = (await versionsOf(store)).find((entry) => entry.id === id)
  if (!version) throw new Error(`No version ${id} of this document; list gives the IDs`)
  return version
}

/** Everyone on a board would see what an older version still held, which is the person's call. */
function assertOnNoBoard(store: EditorStore): void {
  if (boardStanding(store) || isStartingToHost(store))
    throw new Error('This document is on a live board; the person can restore a version there')
}

async function restore(
  store: EditorStore,
  id: string,
  signal?: AbortSignal,
  reply?: ReplyCall | null
): Promise<void> {
  assertOnNoBoard(store)
  if (!canRestoreVersions(store)) throw new Error('This document cannot be restored here')
  const version = await versionOf(store, id)
  const release = await acquireDocumentEdit(store, signal)
  try {
    await whenPersonIsDone(store, signal)
    // The person can share the document while this waits, and while the version is read.
    assertOnNoBoard(store)
    await changeForReply(store, 'version_history', reply, () =>
      restoreVersion(store, version, () => assertOnNoBoard(store))
    )
  } finally {
    release()
  }
}

export const versionHistory: AppToolHandler<'version_history'> = async (
  { store, documentName },
  { action, version, name, description },
  signal,
  reply
) => {
  if (action === 'list') return { versions: (await versionsOf(store)).map(summary) }
  if (action === 'save') {
    if (name === undefined) throw new Error('save needs a name for the version')
    const info = { name, description: description ?? '' }
    return summary(await saveVersion(store, info))
  }
  const id = needed(version, 'version', action)
  if (action === 'restore') {
    await restore(store, id, signal, reply)
    return { restored: id, note: 'The document as it was is in the list as its own version.' }
  }
  const chosen = await versionOf(store, id)
  if (action === 'open_copy') {
    const copyName = name ?? `${documentName} (${chosen.name ?? 'earlier version'})`
    await duplicateVersion(store, chosen, copyName)
    return { opened: copyName, note: 'list_documents gives its document_id.' }
  }
  if (name === undefined && description === undefined)
    throw new Error('rename needs a new name, a description, or both')
  const newName = name ?? chosen.name
  if (!newName) throw new Error('This version has no name yet, so rename needs one too')
  const info = { name: newName, description: description ?? chosen.description }
  await editVersion(chosen, info)
  return summary({ ...chosen, ...info })
}
