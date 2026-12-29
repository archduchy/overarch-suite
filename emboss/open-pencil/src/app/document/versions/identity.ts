import { getRecoveryStore } from '@/app/document/recovery/store'
import { setRecoveryVersionsId } from '@/app/document/recovery/versions'
import type { EditorStore } from '@/app/editor/session'
import { getTabForStore } from '@/app/tabs/state'

import { findLostVersion } from './lost'
import { getVersionStore } from './store'
import type { VersionStore } from './types'

/** GUID sessions 0 and 1 name the document in every file Figma writes, so they tell none apart. */
const FIRST_OWN_SESSION = 2

const fileIds = new WeakMap<FileSystemFileHandle, string>()
/** The identity each document's versions were last kept under. */
const knownIds = new WeakMap<EditorStore, string>()
/** The identities being worked out for documents with no file, so asking twice agrees. */
const deciding = new WeakMap<EditorStore, Promise<string>>()
/** The open document each id written in a file belongs to; another with it is a copy. */
const claims = new Map<string, WeakRef<EditorStore>>()

function know(store: EditorStore, id: string): void {
  knownIds.set(store, id)
  setRecoveryVersionsId(store.getRecoveryId(), isUnsaved(id) ? id : null)
}

/** Marks a tab's document as a copy, so its versions start anew. */
export function markDocumentCopy(store: EditorStore): void {
  know(store, recoveryIdentity(store))
}

function recoveryIdentity(store: EditorStore): string {
  return `recovery:${store.getRecoveryId()}`
}

/** The document's stored or file identity; null while it has neither. */
async function savedId(store: EditorStore, versions: VersionStore): Promise<string | null> {
  const binding = store.getStorageBinding()
  if (binding) return `storage:${JSON.stringify([binding.providerId, binding.documentId])}`
  const path = store.getDocumentFilePath()
  if (path && !path.startsWith('blob:')) return `file:${path}`
  const handle = store.getSourceIdentity().handle
  if (!handle) return null
  const id = fileIds.get(handle) ?? (await versions.fileId(handle))
  fileIds.set(handle, id)
  return id
}

function claim(id: string, store: EditorStore): boolean {
  const owner = claims.get(id)?.deref()
  if (owner && owner !== store && getTabForStore(owner)) return false
  claims.set(id, new WeakRef(store))
  return true
}

/** The identity from the id the document's `.fig` carries; null for one that tells none apart. */
function carriedId(store: EditorStore): string | null {
  const { rootId } = store.graph
  const own = Number(rootId.split(':', 1)[0]) >= FIRST_OWN_SESSION
  return own ? `document:${rootId}` : null
}

/** Whether a recovery copy other than the document's own names `id` as its history. */
async function isLeftBehind(id: string, store: EditorStore): Promise<boolean> {
  const copies = await getRecoveryStore().list()
  return copies.some((copy) => copy.versionsId === id && copy.id !== store.getRecoveryId())
}

/**
 * The identity of a document with no file or storage to name it: the id its `.fig` carries, which
 * lasts through a download or a recovery copy. A copy beside it, open or waiting in Unsaved work,
 * or a file from Figma, whose id every file shares, goes by its recovery id instead; read again
 * from its file, such a copy goes back to the history it had.
 */
async function decideUnsavedId(store: EditorStore, versions: VersionStore): Promise<string> {
  const id = carriedId(store)
  const lost = await findLostVersion(store, versions)
  const free = id !== null && !(await isLeftBehind(id, store))
  if (id && free) {
    const [latest] = await versions.list(id)
    const newer = !lost || (latest && latest.createdAt > lost.createdAt)
    if (newer && claim(id, store)) return id
  }
  return lost?.documentId ?? recoveryIdentity(store)
}

async function unsavedId(store: EditorStore, versions: VersionStore): Promise<string> {
  const known = knownIds.get(store)
  if (known !== undefined && isUnsaved(known)) return known
  const pending = deciding.get(store)
  if (pending) return pending
  const decision = decideUnsavedId(store, versions).then((id) => {
    // Another document took the tab, or this one was restored or marked a copy, meanwhile.
    if (deciding.get(store) !== decision) return unsavedId(store, versions)
    deciding.delete(store)
    know(store, id)
    return id
  })
  deciding.set(store, decision)
  // One that fails is worked out again the next time.
  decision.catch(() => {
    if (deciding.get(store) === decision) deciding.delete(store)
  })
  return decision
}

function isUnsaved(id: string): boolean {
  return id.startsWith('document:') || id.startsWith('recovery:')
}

/**
 * Which document `store` holds, the same each time that document is opened. Once a document
 * without a file is saved to one, its versions follow it there; Save As from one file to another
 * leaves them with the first.
 */
export async function versionDocumentId(
  store: EditorStore,
  versions: VersionStore = getVersionStore()
): Promise<string> {
  const saved = await savedId(store, versions)
  if (saved === null) return unsavedId(store, versions)
  // Versions being kept as the document is saved are moved once it is known where they went.
  await deciding.get(store)?.catch(() => undefined)
  const before = knownIds.get(store)
  if (before !== undefined && before !== saved && isUnsaved(before)) {
    await versions.reassign(before, saved)
  }
  know(store, saved)
  return saved
}

/**
 * Gives a document restored from a recovery copy the history it had: the one its copy names. A
 * copy from before copies named one kept versions of its own under its recovery id, or shares
 * the history of the document it carries.
 */
export async function restoreVersionDocument(
  store: EditorStore,
  { id, versionsId }: { id: string; versionsId?: string | null },
  versions: VersionStore = getVersionStore()
): Promise<void> {
  deciding.delete(store)
  const own = `recovery:${id}`
  let restored = versionsId ?? null
  if (!restored) restored = (await versions.list(own)).length > 0 ? own : carriedId(store)
  if (!restored) return
  claims.set(restored, new WeakRef(store))
  know(store, restored)
}

/** Another document took the tab, so the versions of the one before are not its own. */
export function forgetVersionDocument(store: EditorStore): void {
  knownIds.delete(store)
  deciding.delete(store)
  setRecoveryVersionsId(store.getRecoveryId(), null)
}
